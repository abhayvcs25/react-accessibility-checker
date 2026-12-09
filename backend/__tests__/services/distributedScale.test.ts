import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Server } from 'node:http';
import express from 'express';
import {
  afterAll,
  describe,
  expect,
  it,
} from 'vitest';
import { BatchLedger } from '../../src/ai/batchLedger.js';
import {
  MODEL_CANDIDATES,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type { ProviderCompletion, ProviderRequest } from '../../src/ai/contracts.js';
import { createInternalRuntimeRouter } from '../../src/routes/internalRuntime.js';
import type {
  AiTargetPayload,
  IbmArtifactPayload,
  QueueRuntime,
} from '../../src/runtime/queueRuntime.js';
import { runBareIbmScan } from '../../src/services/checker.js';
import { DistributedProjectAnalysis } from '../../src/services/distributedProjectAnalysis.js';

const sizes = [20, 60, 100, 150];
const fakeModelId: CandidateModelId = 'openai/gpt-oss-120b';
const fakeProviderId = 'groq';
const internalToken = 'phase9-fake-worker-token-32-characters';
const originalFakeCandidate: ModelCandidate = structuredClone(
  MODEL_CANDIDATES[fakeModelId],
);

function enableFakeModel(): void {
  const candidate = MODEL_CANDIDATES[fakeModelId];
  candidate.verificationStatus = 'verified';
  candidate.accountVerificationStatus = 'verified';
  candidate.runtimeVerificationStatus = 'verified';
  candidate.accountEligibility = 'zero_cost_eligible';
  candidate.eligibility = 'eligible';
  candidate.operatorEnabled = true;
  candidate.structuredOutput = 'strict_json_schema';
  candidate.documentedCapabilities.apiParameters.responseFormat = 'documented';
  candidate.documentedCapabilities.strictJsonSchemaParameter = 'documented';
  candidate.documentedCapabilities.strictJsonSchemaModelSupport = 'documented';
  candidate.maxOutputTokens ??= 4_096;
  candidate.outputLimitEvidence = 'provider_documented';
}

function restoreFakeModel(): void {
  Object.assign(MODEL_CANDIDATES[fakeModelId], originalFakeCandidate);
}

function rounded(value: number): number {
  return Number(value.toFixed(2));
}

function latencySummary(values: number[]) {
  if (values.length === 0) {
    return { count: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  }
  const sorted = [...values].sort((left, right) => left - right);
  const sum = sorted.reduce((total, value) => total + value, 0);
  const percentile = (fraction: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
  return {
    count: sorted.length,
    meanMs: rounded(sum / sorted.length),
    p50Ms: rounded(percentile(0.5)),
    p95Ms: rounded(percentile(0.95)),
    maxMs: rounded(sorted[sorted.length - 1] ?? 0),
  };
}

function createRuntime(
  queuedIbm: IbmArtifactPayload[],
  queuedAi: AiTargetPayload[],
  queuedAt: Map<string, number>,
): QueueRuntime {
  return {
    ibmQueue: {} as never,
    ibmArtifactQueue: {} as never,
    aiQueue: {} as never,
    aiTargetQueue: {} as never,
    enqueueStub: async () => ({ jobId: 'stub' }),
    enqueueIbmArtifact: async (payload) => {
      queuedIbm.push(payload);
      queuedAt.set(payload.ibmJobId, performance.now());
      return { jobId: payload.ibmJobId };
    },
    enqueueAiTarget: async (payload) => {
      queuedAi.push(payload);
      queuedAt.set(payload.aiJobId, performance.now());
      return { jobId: payload.attemptId };
    },
    close: async () => undefined,
  };
}

async function listen(app: express.Express): Promise<{
  server: Server;
  baseUrl: string;
}> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Fake worker API did not bind.');
  }
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function postJson(
  baseUrl: string,
  path: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${internalToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json() as Record<string, unknown>,
  };
}

function makeProject(targetCount: number) {
  const buttons = Array.from(
    { length: targetCount },
    (_, index) => `  <button>Save item ${index}</button>`,
  ).join('\n');
  const source = `export const App = () => (\n<main>\n${buttons}\n</main>\n);`;
  const htmlParts = Array.from({ length: 3 }, (_, index) => {
    const file = `public/page-${index + 1}.html`;
    const content = `<!doctype html><html lang="en"><body><main><h1>Page ${index + 1}</h1><img src="logo-${index + 1}.png"></main></body></html>`;
    return {
      relativePath: file,
      content: Buffer.from(content, 'utf8'),
      byteLength: Buffer.byteLength(content),
    };
  });
  return [
    {
      relativePath: 'src/App.tsx',
      content: Buffer.from(source, 'utf8'),
      byteLength: Buffer.byteLength(source),
    },
    ...htmlParts,
  ];
}

function fakeProviderCompletion(
  request: ProviderRequest,
  context: {
    targetId: string;
    ruleIds: string[];
    status: 'no_issue_detected' | 'insufficient_context';
    evidenceRefIds: string[];
    providerRequestId: string;
  },
): ProviderCompletion {
  return {
    providerId: fakeProviderId,
    modelId: request.modelId,
    providerRequestId: context.providerRequestId,
    finishReason: 'stop',
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      source: 'unknown',
    },
    status: 'complete',
    text: JSON.stringify({
      results: context.ruleIds.map((ruleId) => ({
        targetId: context.targetId,
        ruleId,
        result: context.status === 'insufficient_context' ? 'incomplete' : 'pass',
        ...(context.status === 'insufficient_context'
          ? { reason: 'Deterministic fake provider cannot resolve the rule.' }
          : { message: 'Deterministic fake provider found no issue in the evidence.' }),
        evidenceRefs: context.status === 'insufficient_context'
          ? []
          : context.evidenceRefIds.slice(0, 1),
      })),
    }),
  };
}

describe('distributed target scale fixtures', () => {
  afterAll(restoreFakeModel);

  it.each(sizes)(
    'processes %i targets with three IBM and five fake AI workers',
    async (targetCount) => {
      enableFakeModel();
      expect(MODEL_CANDIDATES[fakeModelId].operatorEnabled).toBe(true);

      const ledger = new BatchLedger({ filePath: ':memory:' });
      const queuedIbm: IbmArtifactPayload[] = [];
      const queuedAi: AiTargetPayload[] = [];
      const queuedAt = new Map<string, number>();
      const runtime = createRuntime(queuedIbm, queuedAi, queuedAt);
      const coordinator = new DistributedProjectAnalysis(
        ledger,
        runtime,
        {
          RAC_CONTEXTUAL_AI_ENABLED: 'true',
          GROQ_API_KEY: 'test-groq-secret-placeholder',
          AI_WORKER_MODEL_IDS: fakeModelId,
          DISTRIBUTED_TARGET_CEILING: '150',
        },
      );

      const app = express();
      app.use(express.json({ limit: '10mb' }));
      app.use(createInternalRuntimeRouter(runtime, ledger, internalToken, {
        onIbmResult: (analysisId, artifactId, result) =>
          coordinator.onIbmResult(analysisId, artifactId, result),
        onAiResult: (analysisId) => coordinator.onAiResult(analysisId),
      }));
      const { server, baseUrl } = await listen(app);
      const startedAt = performance.now();
      const memoryBefore = process.memoryUsage().rss;
      const cpuBefore = process.cpuUsage();
      const ibmQueueLatencies: number[] = [];
      const ibmScanDurations: number[] = [];
      const aiQueueLatencies: number[] = [];
      const ibmWorkerInstances = new Set<string>();
      const aiWorkerInstances = new Set<string>();
      let fakeProviderCalls = 0;

      try {
        const { analysisId } = await coordinator.accept(
          makeProject(targetCount),
          'phase9-mock-scale',
          true,
        );
        const queuedStatus = await coordinator.getStatus(analysisId);
        expect(queuedIbm).toHaveLength(3);
        expect(queuedStatus?.counts.ibm).toMatchObject({
          total: 3,
          queued: 3,
          completed: 0,
          failed: 0,
        });

        await Promise.all(queuedIbm.map(async (job, index) => {
          const workerInstanceId = `phase9-ibm-${(index % 3) + 1}`;
          ibmWorkerInstances.add(workerInstanceId);
          const claimedAt = performance.now();
          const work = await postJson(
            baseUrl,
            `/api/internal/work/ibm-artifact/${encodeURIComponent(job.ibmJobId)}`,
            { workerInstanceId, fencingToken: job.fencingToken },
          );
          expect(work.status).toBe(200);
          const payload = work.body as unknown as {
            html: string;
            artifactId: string;
            fencingToken: string;
          };
          ibmQueueLatencies.push(claimedAt - (queuedAt.get(job.ibmJobId) ?? claimedAt));
          const scanStartedAt = performance.now();
          const result = await runBareIbmScan(
            payload.html,
            `phase9-${targetCount}-${payload.artifactId}`,
          );
          ibmScanDurations.push(performance.now() - scanStartedAt);
          const submission = await postJson(
            baseUrl,
            `/api/internal/results/ibm-artifact/${encodeURIComponent(job.ibmJobId)}`,
            {
              workerInstanceId,
              fencingToken: payload.fencingToken,
              status: 'succeeded',
              summary: result.summary,
              issues: result.issues,
            },
          );
          expect(submission.status).toBe(200);
        }));
        expect(ibmWorkerInstances.size).toBe(3);

        expect(queuedAi.length).toBe(targetCount);
        const fakeAiWorkers = Array.from(
          { length: 5 },
          (_, index) => `phase9-ai-${index + 1}`,
        );
        await Promise.all(queuedAi.map(async (job, index) => {
          const workerInstanceId = fakeAiWorkers[index % fakeAiWorkers.length];
          if (!workerInstanceId) throw new Error('Fake AI worker assignment is missing.');
          aiWorkerInstances.add(workerInstanceId);
          const workStartedAt = performance.now();
          const workResponse = await postJson(
            baseUrl,
            `/api/internal/work/ai-target/${encodeURIComponent(job.aiJobId)}`,
            {
              workerInstanceId,
              attemptId: job.attemptId,
              fencingToken: job.fencingToken,
              providerId: job.providerId,
              modelId: job.modelId,
            },
          );
          expect(workResponse.status).toBe(200);
          const work = workResponse.body as unknown as {
            targetId: string;
            providerId: string;
            modelId: CandidateModelId;
            request: ProviderRequest;
            ruleIds: string[];
            evidenceRefIds: string[];
            fencingToken: string;
          };
          aiQueueLatencies.push(
            workStartedAt - (queuedAt.get(job.aiJobId) ?? workStartedAt),
          );
          expect(work.request.modelId).toBe(fakeModelId);
          expect(work.request.responseFormat).toBe('strict_json_schema');
          expect(work.request.messages.length).toBeGreaterThan(0);

          fakeProviderCalls += 1;
          const status = index % 10 === 0 || work.evidenceRefIds.length === 0
            ? 'insufficient_context'
            : 'no_issue_detected';
          const completion = fakeProviderCompletion(work.request, {
            targetId: work.targetId,
            ruleIds: work.ruleIds,
            status,
            evidenceRefIds: work.evidenceRefIds,
            providerRequestId: `phase9-fake-${targetCount}-${index}`,
          });
          const submitted = await postJson(
            baseUrl,
            `/api/internal/results/ai-target/${encodeURIComponent(job.aiJobId)}`,
            {
              workerInstanceId,
              attemptId: job.attemptId,
              fencingToken: work.fencingToken,
              providerId: work.providerId,
              modelId: work.modelId,
              completion,
            },
          );
          expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
        }));
        expect(aiWorkerInstances.size).toBe(5);
        expect(fakeProviderCalls).toBe(targetCount);

        const duplicateJob = queuedAi[0];
        if (!duplicateJob) throw new Error('Expected at least one fake AI job.');
        const duplicate = await postJson(
          baseUrl,
          `/api/internal/results/ai-target/${encodeURIComponent(duplicateJob.aiJobId)}`,
          {
            workerInstanceId: fakeAiWorkers[0],
            attemptId: duplicateJob.attemptId,
            fencingToken: duplicateJob.fencingToken,
            providerId: duplicateJob.providerId,
            modelId: duplicateJob.modelId,
          },
        );
        expect(duplicate.status).toBe(409);

        const status = await coordinator.getStatus(analysisId);
        const report = await coordinator.getReport(analysisId);
        expect(status?.status).toBe('partial');
        expect(status?.counts.ibm).toMatchObject({
          total: 3,
          queued: 0,
          completed: 3,
          failed: 0,
        });
        expect(status?.counts.ai).toMatchObject({
          total: targetCount,
          queued: 0,
          running: 0,
          completed: targetCount,
          failed: 0,
        });
        expect(status?.targets).toMatchObject({
          extracted: targetCount,
          eligible: targetCount,
          completed: targetCount,
          skipped: 0,
          technicallyFailed: 0,
          ceiling: 150,
        });
        expect(report).not.toBeNull();
        expect(report?.ibm.scanCount).toBe(3);
        expect(report?.ibm.artifacts).toHaveLength(3);
        expect(report?.index.completeness).toBe('partial');
        expect(report?.index.limitsHit).toContain('source-excerpt-truncated');
        expect(report?.budget.scheduledCount).toBe(targetCount);
        expect(report?.advisoryReport.status).not.toBe('not_run');

        const outcomes = ledger.getDistributedAiOutcomeRecords(analysisId);
        expect(outcomes).toHaveLength(targetCount);
        for (const outcome of outcomes) {
          expect(outcome.status).toBe('succeeded');
          expect(outcome.attemptCount).toBe(1);
          expect(new Set(outcome.attemptedModelIds).size).toBe(outcome.attemptedModelIds.length);
          expect(outcome.attemptedModelIds.length).toBeLessThanOrEqual(3);
          expect(ledger.getAiTargetJobPayload(outcome.jobId)?.activeAttemptId).toBeNull();
          expect(outcome.results).toHaveLength(outcome.ruleIds.length);
        }

        const eligibleRuleAssessments = report?.ruleCoverage.reduce(
          (total, rule) => total + rule.scheduledUnitCount,
          0,
        ) ?? 0;
        const withheldRuleAssessments = report?.ruleCoverage.reduce(
          (total, rule) => total + rule.notAssessedCount,
          0,
        ) ?? 0;
        const withheldRuleDetails = report?.ruleCoverage
          .filter((rule) => rule.notAssessedCount > 0)
          .map((rule) => ({
            ruleId: rule.ruleId,
            notAssessedCount: rule.notAssessedCount,
            reasons: rule.reasons,
          })) ?? [];
        const validInsufficientContextResults = outcomes.reduce(
          (total, outcome) => total + outcome.results.filter(
            (result) => result.status === 'insufficient_context',
          ).length,
          0,
        );
        const cannotBeAssessedTargets = outcomes.filter(
          (outcome) => outcome.status === 'cannot_be_assessed',
        ).length;
        const elapsedMs = performance.now() - startedAt;
        const memoryDeltaBytes = process.memoryUsage().rss - memoryBefore;
        const cpuUsage = process.cpuUsage(cpuBefore);
        const fixtureResults = {
          extractedTargets: status?.targets.extracted,
          eligibleTargets: status?.targets.eligible,
          eligibleRuleAssessments,
          eligibleRuleIds: report?.ruleCoverage
            .filter((rule) => rule.scheduledUnitCount > 0)
            .map((rule) => rule.ruleId),
          queuedTargetJobs: status?.counts.ai.total,
          completedTargetJobs: status?.counts.ai.completed,
          ibmArtifacts: status?.counts.ibm.total,
          ibmArtifactResults: status?.counts.ibm.completed,
          ibmWorkers: [...ibmWorkerInstances],
          aiWorkers: [...aiWorkerInstances],
          withheldRuleAssessments,
          withheldRuleDetails,
          validInsufficientContextResults,
          technicalFailures: status?.counts.ai.failed,
          cannotBeAssessedTargets,
          duplicateSubmissionHttpStatus: duplicate.status,
          fakeProviderCalls,
          aiQueueLatencyMs: latencySummary(aiQueueLatencies),
          ibmQueueLatencyMs: latencySummary(ibmQueueLatencies),
          ibmScanElapsedMs: ibmScanDurations.map(rounded),
          targetJobsPerSecond: rounded(targetCount / (elapsedMs / 1000)),
          extractedTargetsPerSecond: rounded(targetCount / (elapsedMs / 1000)),
          elapsedMs: rounded(elapsedMs),
          memoryDeltaBytes,
          cpuUserMs: rounded(cpuUsage.user / 1000),
          cpuSystemMs: rounded(cpuUsage.system / 1000),
          indexCompleteness: report?.index.completeness,
          indexLimits: report?.index.limitsHit,
        };
        console.info('[phase9-mock-scale]', JSON.stringify(fixtureResults));

        expect(eligibleRuleAssessments).toBeGreaterThan(targetCount);
        expect(withheldRuleAssessments).toBeGreaterThan(0);
        expect(withheldRuleDetails.every((rule) => rule.reasons.length > 0)).toBe(true);
        expect(validInsufficientContextResults).toBeGreaterThan(0);
        expect(cannotBeAssessedTargets).toBe(0);
      } finally {
        await closeServer(server);
        ledger.close();
      }
    },
    60_000,
  );

  it('deduplicates AI dispatch when status polling races after IBM completion', async () => {
    enableFakeModel();
    const ledger = new BatchLedger({ filePath: ':memory:' });
    const queuedIbm: IbmArtifactPayload[] = [];
    const queuedAi: AiTargetPayload[] = [];
    const runtime = createRuntime(queuedIbm, queuedAi, new Map());
    let releaseEnqueue!: () => void;
    let notifyEnqueueStarted!: () => void;
    const enqueueStarted = new Promise<void>((resolve) => {
      notifyEnqueueStarted = resolve;
    });
    const enqueueGate = new Promise<void>((resolve) => {
      releaseEnqueue = resolve;
    });
    runtime.enqueueAiTarget = async (payload) => {
      queuedAi.push(payload);
      notifyEnqueueStarted();
      await enqueueGate;
      return { jobId: payload.attemptId };
    };
    const coordinator = new DistributedProjectAnalysis(ledger, runtime, {
      RAC_CONTEXTUAL_AI_ENABLED: 'true',
      GROQ_API_KEY: 'test-groq-secret-placeholder',
      AI_WORKER_MODEL_IDS: fakeModelId,
    });

    try {
      const { analysisId } = await coordinator.accept(
        makeProject(1),
        'phase9-poll-race',
        true,
      );
      const jobs = [...queuedIbm];
      let finalResult: Promise<void> | undefined;
      for (const [index, job] of jobs.entries()) {
        ledger.claimIbmArtifactJob(
          job.ibmJobId,
          `phase9-ibm-${index}`,
          job.fencingToken,
        );
        ledger.recordIbmArtifactResult(
          job.ibmJobId,
          job.fencingToken,
          'succeeded',
          {},
          [],
        );
        const result = coordinator.onIbmResult(analysisId, job.artifactId, {
          status: 'succeeded',
          summary: {},
          issues: [],
        });
        if (index === jobs.length - 1) {
          finalResult = result;
          await enqueueStarted;
          await Promise.all([
            coordinator.getStatus(analysisId),
            coordinator.getStatus(analysisId),
            coordinator.getStatus(analysisId),
          ]);
        } else {
          await result;
        }
      }

      releaseEnqueue();
      await finalResult;
      expect(queuedAi).toHaveLength(1);
      expect(ledger.getDistributedJobCounts(analysisId).ai.total).toBe(1);
    } finally {
      releaseEnqueue();
      ledger.close();
      restoreFakeModel();
    }
  });

  it('fails over a BlockRun 429 to an eligible non-BlockRun provider immediately', async () => {
    enableFakeModel();
    const ledger = new BatchLedger({ filePath: ':memory:' });
    const queuedIbm: IbmArtifactPayload[] = [];
    const queuedAi: AiTargetPayload[] = [];
    const runtime = createRuntime(queuedIbm, queuedAi, new Map());
    const coordinator = new DistributedProjectAnalysis(ledger, runtime, {
      RAC_CONTEXTUAL_AI_ENABLED: 'true',
      GROQ_API_KEY: 'test-groq-secret-placeholder',
      AI_WORKER_MODEL_IDS: fakeModelId,
    });

    try {
      ledger.createAnalysis({
        analysisId: 'analysis-blockrun-failover',
        projectId: 'project-blockrun-failover',
        mode: 'distributed',
        targetCeiling: 1,
      });
      ledger.createTarget({
        targetId: 'target-blockrun-failover',
        analysisId: 'analysis-blockrun-failover',
        projectId: 'target-blockrun-failover',
        targetKind: 'button',
      });
      const aiJobId = ledger.createAiTargetJob({
        aiJobId: 'blockrun-job',
        analysisId: 'analysis-blockrun-failover',
        targetId: 'target-blockrun-failover',
        ruleIds: ['BUTTON-PURPOSE-CLARITY'],
        providerId: 'blockrun',
        modelId: 'nvidia/nemotron-3.5-bolt',
        requestPayload: {
          modelId: 'nvidia/nemotron-3.5-bolt',
          messages: [
            { role: 'system', content: 'Return one JSON object.' },
            { role: 'user', content: '{"targetId":"target-blockrun-failover","rules":[],"context":{}}' },
          ],
          maxOutputTokens: 1_536,
          timeoutMs: 45_000,
          responseFormat: 'strict_json_schema',
          responseSchema: { name: 'assessment', schema: {} },
        },
      });
      expect(ledger.claimAiTargetJob(
        aiJobId,
        'blockrun-worker-1',
        'blockrun-attempt-1',
        'blockrun-fence-1',
        'blockrun',
        'nvidia/nemotron-3.5-bolt',
      )).toBe(true);

      const failedOver = await coordinator.failoverBlockRunRateLimit({
        aiJobId,
        attemptId: 'blockrun-attempt-1',
        fencingToken: 'blockrun-fence-1',
        providerId: 'blockrun',
      });

      expect(failedOver).toBe(true);
      expect(queuedAi).toHaveLength(1);
      expect(queuedAi[0]).toMatchObject({
        aiJobId,
        providerId: fakeProviderId,
        modelId: fakeModelId,
      });
      expect(ledger.getAiTargetJobPayload(aiJobId)).toMatchObject({
        status: 'in_progress',
        attemptCount: 2,
        attemptedModelIds: ['nvidia/nemotron-3.5-bolt', fakeModelId],
      });
    } finally {
      ledger.close();
      restoreFakeModel();
    }
  });
});
