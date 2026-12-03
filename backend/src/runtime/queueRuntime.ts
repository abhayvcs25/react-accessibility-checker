import { randomUUID } from 'node:crypto';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import logger from '../logger.js';
import { runBareIbmScan } from '../services/checker.js';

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

export interface QueueRuntime {
  ibmQueue: Queue<StubQueuePayload>;
  ibmArtifactQueue: Queue<IbmArtifactPayload>;
  aiQueue: Queue<StubQueuePayload>;
  close(): Promise<void>;
  enqueueStub(kind: StubQueueKind): Promise<{ jobId: string }>;
  enqueueIbmArtifact(payload: IbmArtifactPayload): Promise<{ jobId: string }>;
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
    async close() {
      await Promise.all([
        ibmQueue.close(),
        aiQueue.close(),
        ibmArtifactQueue.close(),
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
  aiModelCapabilities?: readonly string[];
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
      lockDuration: 120_000,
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
