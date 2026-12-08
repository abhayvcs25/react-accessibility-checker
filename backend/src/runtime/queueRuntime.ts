import { randomUUID } from 'node:crypto';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import logger from '../logger.js';
import { runBareIbmScan } from '../services/checker.js';
import { createProviderRegistry } from '../ai/providerRegistry.js';
import type { CandidateModelId } from '../ai/config.js';
import { ProviderRequestError, type ProviderRequest } from '../ai/contracts.js';

const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RATE_LIMIT_WAIT_MS = 30_000;

async function waitForAbortableDelay(
  delayMs: number,
  signal?: AbortSignal,
  cancelMessage = 'Operation was cancelled.',
): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error(cancelMessage);
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error(cancelMessage),
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

export class SharedAiRedisQuota {
  private readonly connection: IORedis;

  constructor(redisUrl: string) {
    this.connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
    });
  }

  async reserve(providerId: string, modelId: string, ttlMs = 180_000): Promise<boolean> {
    const key = `rac:ai:active:${providerId}:${modelId}`;
    const result = await this.connection.set(
      key,
      '1',
      'PX',
      ttlMs,
      'NX',
    );
    return result === 'OK';
  }

  async reserveWhenAvailable(
    providerId: string,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const key = `rac:ai:active:${providerId}:${modelId}`;
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new Error('AI model quota reservation was cancelled.');
      }
      if (await this.reserve(providerId, modelId)) return;

      const ttlMs = await this.connection.pttl(key);
      const delayMs = ttlMs === -2
        ? 0
        : Math.max(50, Math.min(1_000, ttlMs > 0 ? ttlMs : 1_000));
      if (delayMs === 0) continue;

      await waitForAbortableDelay(
        delayMs,
        signal,
        'AI model quota reservation was cancelled.',
      );
    }
  }

  async release(providerId: string, modelId: string): Promise<void> {
    await this.connection.del(`rac:ai:active:${providerId}:${modelId}`);
  }

  async waitForProviderRequest(
    providerId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (providerId !== 'sea-lion') return;

    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new Error('AI provider request was cancelled.');
      }

      const retryAfterMs = await this.connection.eval(
        [
          "local now = redis.call('TIME')",
          'local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)',
          "redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs - 60000)",
          "local count = redis.call('ZCARD', KEYS[1])",
          'if count >= tonumber(ARGV[2]) then',
          "  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')",
          '  return math.max(1, tonumber(oldest[2]) + 60000 - nowMs)',
          'end',
          "redis.call('ZADD', KEYS[1], nowMs, ARGV[1])",
          "redis.call('PEXPIRE', KEYS[1], 60000)",
          'return 0',
        ].join('\n'),
        1,
        'rac:ai:requests:sea-lion',
        randomUUID(),
        10,
      );
      if (typeof retryAfterMs !== 'number' || !Number.isSafeInteger(retryAfterMs)) {
        throw new Error('SEA-LION shared request limiter returned an invalid result.');
      }
      if (retryAfterMs === 0) return;

      await waitForAbortableDelay(
        retryAfterMs,
        signal,
        'AI provider request was cancelled.',
      );
    }
  }

  async reserveOutputTokens(
    modelId: string,
    estimatedTokens: number,
    windowMs = 60_000,
    limitPerWindow = 1_000,
  ): Promise<number> {
    if (!Number.isFinite(limitPerWindow) || limitPerWindow <= 0) {
      return 0;
    }
    const effectiveWindowMs = Math.max(1, Math.floor(windowMs));
    const effectiveLimit = Math.max(1, Math.floor(limitPerWindow));
    const tokens = Math.min(effectiveLimit, Math.max(1, Math.floor(estimatedTokens)));
    const member = `${randomUUID()}:${tokens}`;

    const waitMs = await this.connection.eval(
      [
        "local now = redis.call('TIME')",
        'local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)',
        'local windowMs = tonumber(ARGV[3])',
        'local limit = tonumber(ARGV[4])',
        'local needed = tonumber(ARGV[2])',
        "redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs - windowMs)",
        "local entries = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')",
        'local used = 0',
        'for i = 1, #entries, 2 do',
        "  local tok = tonumber(string.match(entries[i], ':(%d+)$')) or 0",
        '  used = used + tok',
        'end',
        'if used + needed > limit then',
        '  local remaining = used',
        '  for i = 1, #entries, 2 do',
        "    local tok = tonumber(string.match(entries[i], ':(%d+)$')) or 0",
        '    remaining = remaining - tok',
        '    if remaining + needed <= limit then',
        '      return math.max(1, tonumber(entries[i + 1]) + windowMs - nowMs)',
        '    end',
        '  end',
        '  return windowMs',
        'end',
        "redis.call('ZADD', KEYS[1], nowMs, ARGV[1])",
        "redis.call('PEXPIRE', KEYS[1], windowMs)",
        'return 0',
      ].join('\n'),
      1,
      `rac:ai:otpm:${modelId}`,
      member,
      tokens,
      effectiveWindowMs,
      effectiveLimit,
    );
    if (typeof waitMs !== 'number' || !Number.isSafeInteger(waitMs) || waitMs < 0) {
      throw new Error('AI output-token budget limiter returned an invalid result.');
    }
    return waitMs;
  }

  async waitForOutputTokenBudget(
    modelId: string,
    estimatedTokens: number,
    limitPerWindow: number,
    windowMs = 60_000,
    signal?: AbortSignal,
  ): Promise<void> {
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new Error('AI output-token budget reservation was cancelled.');
      }
      const waitMs = await this.reserveOutputTokens(
        modelId,
        estimatedTokens,
        windowMs,
        limitPerWindow,
      );
      if (waitMs === 0) return;

      await waitForAbortableDelay(
        Math.min(waitMs, 5_000),
        signal,
        'AI output-token budget reservation was cancelled.',
      );
    }
  }

  async close(): Promise<void> {
    await this.connection.quit();
  }
}

export async function submitAiTargetResult(
  url: string,
  init: RequestInit,
  failureMessage = 'AI target result submission failed',
  fetcher: typeof fetch = globalThis.fetch,
): Promise<boolean> {
  const response = await fetcher(url, init);
  if (response.status === 409) {
    try {
      const body: unknown = await response.clone().json();
      const staleOrCompletedCodes = new Set([
        'AI_TARGET_RESULT_ALREADY_RECORDED',
        'AI_TARGET_RESULT_ALREADY_COMPLETED',
        'AI_TARGET_RESULT_STALE_ASSIGNMENT',
      ]);
      if (
        typeof body === 'object' &&
        body !== null &&
        'code' in body &&
        typeof body.code === 'string' &&
        staleOrCompletedCodes.has(body.code)
      ) {
        return true;
      }
    } catch {
      // The response is not the recognized idempotent conflict.
    }
  }
  if (!response.ok) {
    throw new Error(`${failureMessage} with HTTP ${response.status}.`);
  }
  return false;
}

export type StubQueueKind = 'ibm' | 'ai';

export interface StubQueuePayload {
  kind: StubQueueKind;
  jobId: string;
  attemptId: string;
  fencingToken: string;
  workerInstanceId?: string;
}

export interface IbmArtifactPayload {
  kind: 'ibm';
  ibmJobId: string;
  analysisId: string;
  artifactId: string;
  fencingToken: string;
}

export interface AiTargetPayload {
  kind: 'ai';
  aiJobId: string;
  analysisId: string;
  targetId: string;
  attemptId: string;
  fencingToken: string;
  providerId: string;
  modelId: string;
}

export interface QueueRuntime {
  ibmQueue: Queue<StubQueuePayload>;
  ibmArtifactQueue: Queue<IbmArtifactPayload>;
  aiQueue: Queue<StubQueuePayload>;
  aiTargetQueue?: Queue<AiTargetPayload>;
  close(): Promise<void>;
  enqueueStub(kind: StubQueueKind): Promise<{ jobId: string }>;
  enqueueIbmArtifact(payload: IbmArtifactPayload): Promise<{ jobId: string }>;
  enqueueAiTarget(payload: AiTargetPayload): Promise<{ jobId: string }>;
}

export async function verifyRedisConnection(redisUrl: string): Promise<void> {
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
  });
  try {
    await connection.ping();
  } finally {
    await connection.quit();
  }
}

export function createQueueRuntime(redisUrl: string): QueueRuntime {
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });
  const queueConnection = connection as unknown as ConnectionOptions;

  const ibmQueue = new Queue<StubQueuePayload>('rac-ibm-stub', {
    connection: queueConnection,
  });
  const aiQueue = new Queue<StubQueuePayload>('rac-ai-stub', {
    connection: queueConnection,
  });
  const ibmArtifactQueue = new Queue<IbmArtifactPayload>('rac-ibm-artifacts', {
    connection: queueConnection,
  });
  const aiTargetQueue = new Queue<AiTargetPayload>('rac-ai-targets', {
    connection: queueConnection,
  });

  const enqueueStub = async (kind: StubQueueKind) => {
    const queue = kind === 'ibm' ? ibmQueue : aiQueue;
    const jobId = randomUUID();
    await queue.add(
      'stub',
      {
        kind,
        jobId,
        attemptId: randomUUID(),
        fencingToken: randomUUID(),
      },
      {
        jobId,
        removeOnComplete: 100,
        removeOnFail: 100,
        attempts: 1,
      },
    );
    return { jobId };
  };

  return {
    ibmQueue,
    aiQueue,
    ibmArtifactQueue,
    aiTargetQueue,
    enqueueStub,
    async enqueueIbmArtifact(payload) {
      await ibmArtifactQueue.add(
        'ibm-artifact',
        payload,
        {
          jobId: payload.ibmJobId,
          removeOnComplete: 100,
          removeOnFail: 100,
          attempts: 1,
        },
      );
      return { jobId: payload.ibmJobId };
    },
    async enqueueAiTarget(payload) {
      await aiTargetQueue.add(
        'ai-target',
        payload,
        {
          jobId: payload.attemptId,
          removeOnComplete: 100,
          removeOnFail: 100,
          attempts: 1,
        },
      );
      return { jobId: payload.attemptId };
    },
    async close() {
      await Promise.all([
        ibmQueue.close(),
        aiQueue.close(),
        ibmArtifactQueue.close(),
        aiTargetQueue.close(),
      ]);
      await connection.quit();
    },
  };
}

export interface WorkerRuntimeOptions {
  redisUrl: string;
  kind: StubQueueKind;
  backendUrl: string;
  internalToken: string;
  workerInstanceId: string;
  concurrency?: number;
  aiModelCapabilities?: readonly CandidateModelId[];
}

export async function runStubWorker(options: WorkerRuntimeOptions): Promise<Worker> {
  const workerName = `rac-${options.kind}-stub`;
  const worker = new Worker<StubQueuePayload>(
    workerName,
    async (job: Job<StubQueuePayload>) => {
      const payload = job.data;
      if (
        payload.kind !== options.kind ||
        typeof payload.jobId !== 'string' ||
        typeof payload.attemptId !== 'string' ||
        typeof payload.fencingToken !== 'string'
      ) {
        throw new Error('Invalid stub queue payload.');
      }

      const headers = {
        authorization: `Bearer ${options.internalToken}`,
        'content-type': 'application/json',
      };
      const workResponse = await fetch(
        `${options.backendUrl}/api/internal/work/${options.kind}/${encodeURIComponent(payload.jobId)}`,
        { headers },
      );
      if (!workResponse.ok) {
        throw new Error(`Backend work fetch failed with HTTP ${workResponse.status}.`);
      }

      const submission = await fetch(
        `${options.backendUrl}/api/internal/results/${options.kind}/${encodeURIComponent(payload.jobId)}`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...payload,
            workerInstanceId: options.workerInstanceId,
            status: 'succeeded',
          }),
        },
      );
      if (!submission.ok) {
        throw new Error(`Backend result submission failed with HTTP ${submission.status}.`);
      }
      return { accepted: true };
    },
    {
      connection: new IORedis(options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
      }) as unknown as ConnectionOptions,
      concurrency: options.concurrency ?? 1,
      lockDuration: 30_000,
      stalledInterval: 15_000,
      maxStalledCount: 1,
    },
  );

  worker.on('failed', (job, error) => {
    logger.error(
      { workerInstanceId: options.workerInstanceId, kind: options.kind, jobId: job?.id },
      `Stub ${options.kind} worker job failed: ${error.message}`,
    );
  });
  worker.on('ready', () => {
    logger.info(
      { workerInstanceId: options.workerInstanceId, kind: options.kind },
      `Stub ${options.kind} worker ready`,
    );
  });

  return worker;
}

export async function runAiTargetWorker(
  options: WorkerRuntimeOptions,
): Promise<Worker<AiTargetPayload>> {
  const registry = createProviderRegistry();
  const worker = new Worker<AiTargetPayload>(
    'rac-ai-targets',
    async (job: Job<AiTargetPayload>) => {
      const payload = job.data;
      if (
        payload.kind !== 'ai' ||
        typeof payload.aiJobId !== 'string' ||
        typeof payload.attemptId !== 'string' ||
        typeof payload.fencingToken !== 'string' ||
        typeof payload.modelId !== 'string'
      ) {
        throw new Error('Invalid AI target queue payload.');
      }

      const headers = {
        authorization: `Bearer ${options.internalToken}`,
        'content-type': 'application/json',
      };
      let quota: SharedAiRedisQuota | undefined;
      let quotaReserved = false;
      let workAccepted = false;
      let heartbeatTimer: NodeJS.Timeout | undefined;
      let heartbeatTask: Promise<void> | null = null;
      let heartbeatError: Error | undefined;
      const providerAbort = new AbortController();
      try {
        const workResponse = await fetch(
          `${options.backendUrl}/api/internal/work/ai-target/${encodeURIComponent(payload.aiJobId)}`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              workerInstanceId: options.workerInstanceId,
              attemptId: payload.attemptId,
              fencingToken: payload.fencingToken,
              providerId: payload.providerId,
              modelId: payload.modelId,
            }),
          },
        );
        if (!workResponse.ok) {
          throw new Error(`AI target fetch failed with HTTP ${workResponse.status}.`);
        }
        workAccepted = true;
        const work = await workResponse.json() as {
          request: ProviderRequest;
          providerId: string;
          modelId: string;
          attemptId: string;
          fencingToken: string;
          leaseTtlMs: number;
        };
        if (
          typeof work.attemptId !== 'string' ||
          typeof work.fencingToken !== 'string' ||
          !Number.isSafeInteger(work.leaseTtlMs) ||
          work.leaseTtlMs < 1_000
        ) {
          throw new Error('AI target work response is missing its lease assignment.');
        }
        const renewLease = async (): Promise<void> => {
          try {
            const response = await fetch(
              `${options.backendUrl}/api/internal/work/ai-target/${encodeURIComponent(payload.aiJobId)}/lease`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  workerInstanceId: options.workerInstanceId,
                  attemptId: work.attemptId,
                  fencingToken: work.fencingToken,
                }),
                signal: AbortSignal.timeout(Math.max(1_000, Math.floor(work.leaseTtlMs / 3))),
              },
            );
            if (!response.ok) {
              throw new Error(`AI target lease renewal failed with HTTP ${response.status}.`);
            }
          } catch (error) {
            heartbeatError = error instanceof Error
              ? error
              : new Error('AI target lease renewal failed.');
            providerAbort.abort(heartbeatError);
          }
        };
        heartbeatTimer = setInterval(() => {
          if (!heartbeatTask && !heartbeatError) {
            heartbeatTask = renewLease().finally(() => {
              heartbeatTask = null;
            });
          }
        }, Math.max(250, Math.floor(work.leaseTtlMs / 3)));
        heartbeatTimer.unref();
        if (!options.aiModelCapabilities?.includes(work.modelId as CandidateModelId)) {
          throw new Error(`This AI worker cannot route model ${work.modelId}.`);
        }
        registry.assertWorkerAssignment(
          work.modelId as CandidateModelId,
          options.aiModelCapabilities ?? [],
        );
        const modelStatus = registry.getModelStatus(work.modelId as CandidateModelId);
        if (modelStatus.status !== 'ready') {
          throw new Error(`Model ${work.modelId} is not runnable: ${modelStatus.reason}`);
        }
        const adapter = registry.getAdapter(modelStatus.model.providerId);
        if (!adapter) {
          throw new Error(`No adapter is configured for ${modelStatus.model.providerId}.`);
        }
        quota = new SharedAiRedisQuota(options.redisUrl);
        await quota.reserveWhenAvailable(
          work.providerId,
          work.modelId,
          providerAbort.signal,
        );
        quotaReserved = true;

        let completion: Awaited<ReturnType<typeof adapter.complete>>;
        const otpmLimit = modelStatus.model.accountLimits.outputTokensPerMinute ?? null;
        for (let attempt = 0; ; attempt++) {
          await quota.waitForProviderRequest(work.providerId, providerAbort.signal);
          if (otpmLimit !== null && otpmLimit > 0) {
            const estimatedOutputTokens = Math.min(
              otpmLimit,
              Math.max(1, work.request.maxOutputTokens ?? otpmLimit),
            );
            await quota.waitForOutputTokenBudget(
              work.modelId,
              estimatedOutputTokens,
              otpmLimit,
              60_000,
              providerAbort.signal,
            );
          }
          if (heartbeatError) throw heartbeatError;
          try {
            completion = await adapter.complete({
              ...work.request,
              signal: providerAbort.signal,
            });
            break;
          } catch (error) {
            if (
              error instanceof ProviderRequestError &&
              work.providerId !== 'blockrun' &&
              error.metadata.retryable &&
              error.metadata.retryAfterMs !== null &&
              error.metadata.retryAfterMs > 0 &&
              attempt < MAX_RATE_LIMIT_RETRIES
            ) {
              const retryWaitMs = Math.min(
                error.metadata.retryAfterMs,
                MAX_RATE_LIMIT_WAIT_MS,
              );
              logger.warn(
                {
                  workerInstanceId: options.workerInstanceId,
                  aiJobId: payload.aiJobId,
                  providerId: work.providerId,
                  modelId: work.modelId,
                  attempt: attempt + 1,
                  retryWaitMs,
                },
                'AI provider rate-limited; waiting before retrying same model',
              );
              await waitForAbortableDelay(
                retryWaitMs,
                providerAbort.signal,
                'AI target rate-limit retry was cancelled.',
              );
              continue;
            }
            throw error;
          }
        }
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = undefined;
        }
        if (heartbeatTask) await heartbeatTask;
        if (heartbeatError) throw heartbeatError;
        const alreadyRecorded = await submitAiTargetResult(
          `${options.backendUrl}/api/internal/results/ai-target/${encodeURIComponent(payload.aiJobId)}`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              workerInstanceId: options.workerInstanceId,
              attemptId: payload.attemptId,
              fencingToken: payload.fencingToken,
              providerId: work.providerId,
              modelId: work.modelId,
              completion,
            }),
          },
        );
        return alreadyRecorded
          ? { accepted: true, alreadyCompleted: true }
          : { accepted: true };
      } catch (error) {
        if (workAccepted) {
          try {
            const alreadyRecorded = await submitAiTargetResult(
              `${options.backendUrl}/api/internal/results/ai-target/${encodeURIComponent(payload.aiJobId)}`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  workerInstanceId: options.workerInstanceId,
                  attemptId: payload.attemptId,
                  fencingToken: payload.fencingToken,
                  providerId: payload.providerId,
                  modelId: payload.modelId,
                  error: error instanceof ProviderRequestError
                    ? {
                        name: error.name,
                        message: error.message,
                        metadata: error.metadata,
                      }
                    : error instanceof Error
                      ? { name: error.name, message: error.message }
                      : { name: 'Error', message: 'AI provider request failed.' },
                }),
              },
              'AI target failure submission failed',
            );
            if (alreadyRecorded) {
              return { accepted: true, alreadyCompleted: true };
            }
            if (
              error instanceof ProviderRequestError &&
              payload.providerId === 'blockrun' &&
              error.metadata.kind === 'rate_limited'
            ) {
              return { accepted: true, failureReported: true };
            }
          } catch (submissionError) {
            logger.error(
              { workerInstanceId: options.workerInstanceId, aiJobId: payload.aiJobId },
              `Could not persist AI target failure: ${
                submissionError instanceof Error
                  ? submissionError.message
                  : String(submissionError)
              }`,
            );
          }
        }
        throw error;
      } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (heartbeatTask) await heartbeatTask;
        if (quota) {
          try {
            if (quotaReserved) {
              await quota.release(payload.providerId, payload.modelId);
            }
            await quota.close();
          } catch (error) {
            logger.error(
              { workerInstanceId: options.workerInstanceId, aiJobId: payload.aiJobId },
              `Could not release AI target quota resources: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
      }
    },
    {
      connection: new IORedis(options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
      }) as unknown as ConnectionOptions,
      concurrency: options.concurrency ?? 1,
      lockDuration: 180_000,
      stalledInterval: 30_000,
      maxStalledCount: 1,
    },
  );
  worker.on('ready', () => {
    logger.info(
      { workerInstanceId: options.workerInstanceId, kind: 'ai' },
      'AI target worker ready',
    );
  });
  worker.on('failed', (job, error) => {
    logger.error(
      { workerInstanceId: options.workerInstanceId, jobId: job?.id },
      `AI target worker job failed: ${error.message}`,
    );
  });
  return worker;
}

export async function runIbmArtifactWorker(
  options: WorkerRuntimeOptions,
): Promise<Worker<IbmArtifactPayload>> {
  const worker = new Worker<IbmArtifactPayload>(
    'rac-ibm-artifacts',
    async (job: Job<IbmArtifactPayload>) => {
      const payload = job.data;
      if (
        payload.kind !== 'ibm' ||
        typeof payload.ibmJobId !== 'string' ||
        typeof payload.analysisId !== 'string' ||
        typeof payload.artifactId !== 'string' ||
        typeof payload.fencingToken !== 'string'
      ) {
        throw new Error('Invalid IBM artifact queue payload.');
      }

      const headers = {
        authorization: `Bearer ${options.internalToken}`,
        'content-type': 'application/json',
      };
      const workResponse = await fetch(
        `${options.backendUrl}/api/internal/work/ibm-artifact/${encodeURIComponent(payload.ibmJobId)}`,
        {
          headers,
          body: JSON.stringify({
            workerInstanceId: options.workerInstanceId,
            fencingToken: payload.fencingToken,
          }),
          method: 'POST',
        },
      );
      if (!workResponse.ok) {
        throw new Error(`IBM artifact fetch failed with HTTP ${workResponse.status}.`);
      }
      const work = await workResponse.json() as {
        html: string;
        filePath: string;
        fencingToken: string;
      };
      if (
        typeof work.html !== 'string' ||
        typeof work.filePath !== 'string'
      ) {
        throw new Error('IBM artifact payload is invalid.');
      }

      try {
        const result = await runBareIbmScan(
          work.html,
          `distributed-project-${payload.artifactId}`,
        );
        const submission = await fetch(
          `${options.backendUrl}/api/internal/results/ibm-artifact/${encodeURIComponent(payload.ibmJobId)}`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              workerInstanceId: options.workerInstanceId,
              fencingToken: payload.fencingToken,
              status: 'succeeded',
              summary: result.summary,
              issues: result.issues,
            }),
          },
        );
        if (!submission.ok) {
          throw new Error(`IBM artifact result submission failed with HTTP ${submission.status}.`);
        }
        return { accepted: true };
      } catch (error) {
        const submission = await fetch(
          `${options.backendUrl}/api/internal/results/ibm-artifact/${encodeURIComponent(payload.ibmJobId)}`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              workerInstanceId: options.workerInstanceId,
              fencingToken: payload.fencingToken,
              status: 'failed',
              error: error instanceof Error ? error.message : 'IBM scan failed.',
            }),
          },
        );
        if (!submission.ok) {
          throw new Error(`IBM artifact failure submission failed with HTTP ${submission.status}.`);
        }
        throw error;
      }
    },
    {
      connection: new IORedis(options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
      }) as unknown as ConnectionOptions,
      concurrency: options.concurrency ?? 1,
      lockDuration: 180_000,
      stalledInterval: 30_000,
      maxStalledCount: 1,
    },
  );

  worker.on('ready', () => {
    logger.info(
      { workerInstanceId: options.workerInstanceId, kind: 'ibm' },
      'IBM artifact worker ready',
    );
  });
  worker.on('failed', (job, error) => {
    logger.error(
      { workerInstanceId: options.workerInstanceId, jobId: job?.id },
      `IBM artifact worker job failed: ${error.message}`,
    );
  });

  return worker;
}
