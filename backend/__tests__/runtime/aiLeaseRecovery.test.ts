import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BatchLedger, type JsonValue } from '../../src/ai/batchLedger.js';
import {
  MODEL_CANDIDATES,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import { createInternalRuntimeRouter } from '../../src/routes/internalRuntime.js';
import type {
  AiTargetPayload,
  QueueRuntime,
} from '../../src/runtime/queueRuntime.js';
import { DistributedProjectAnalysis } from '../../src/services/distributedProjectAnalysis.js';

const modelIds: CandidateModelId[] = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];
const originalCandidates = new Map<CandidateModelId, ModelCandidate>();
const internalToken = 'lease-recovery-test-worker-token';

let temporaryDirectory: string;
let ledgerPath: string;
let ledger: BatchLedger;
let server: Server;
let baseUrl: string;
let runtime: QueueRuntime;
let queuedAiTargets: AiTargetPayload[];
const environment: NodeJS.ProcessEnv = {
  ...process.env,
  AI_WORKER_MODEL_IDS: modelIds.join(','),
};

function enableFakeModels(): void {
  for (const modelId of modelIds) {
    const candidate = MODEL_CANDIDATES[modelId];
    originalCandidates.set(modelId, structuredClone(candidate));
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
}

function restoreFakeModels(): void {
  for (const [modelId, candidate] of originalCandidates) {
    Object.assign(MODEL_CANDIDATES[modelId], candidate);
  }
}

function createRuntime(): QueueRuntime {
  queuedAiTargets = [];
  return {
    ibmQueue: {} as never,
    aiQueue: {} as never,
    ibmArtifactQueue: {} as never,
    enqueueStub: async () => ({ jobId: 'stub' }),
    enqueueIbmArtifact: async (payload) => ({ jobId: payload.ibmJobId }),
    enqueueAiTarget: async (payload) => {
      queuedAiTargets.push(payload);
      return { jobId: payload.attemptId };
    },
    close: async () => undefined,
  };
}

async function openRuntime(): Promise<void> {
  ledger = new BatchLedger({
    filePath: ledgerPath,
    attemptLeaseMs: 1_000,
    environment,
  });
  const app = express();
  app.use(express.json());
  app.use(createInternalRuntimeRouter(runtime, ledger, internalToken));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('The lease recovery test server did not bind.');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function closeRuntime(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  ledger.close();
}

function createAnalysis(): void {
  ledger.createAnalysis({
    analysisId: 'analysis-lease',
    projectId: 'project-lease',
    mode: 'distributed',
    targetCeiling: 100,
    extractedTargetCount: 1,
  });
  ledger.createTarget({
    targetId: 'target-lease',
    analysisId: 'analysis-lease',
    projectId: 'source-target-lease',
    targetKind: 'button',
    filePath: 'src/App.tsx',
    sourceExcerpt: '<button>Save</button>',
  });
  ledger.setTargetRuleEligibility({
    analysisId: 'analysis-lease',
    targetId: 'target-lease',
    ruleId: 'BUTTON-PURPOSE-CLARITY',
    status: 'eligible',
  });
  const request: JsonValue = {
    modelId: modelIds[0],
    maxOutputTokens: 512,
    messages: [
      { role: 'system', content: 'Return a structured assessment.' },
      {
        role: 'user',
        content: JSON.stringify({
          targetId: 'source-target-lease',
          providerId: 'groq',
          modelId: modelIds[0],
          context: { evidence: [] },
        }),
      },
    ],
  };
  ledger.createAiTargetJob({
    aiJobId: 'ai-job-lease',
    analysisId: 'analysis-lease',
    targetId: 'target-lease',
    ruleIds: ['BUTTON-PURPOSE-CLARITY'],
    providerId: MODEL_CANDIDATES[modelIds[0]].providerId,
    modelId: modelIds[0],
    requestPayload: request,
  });
  ledger.claimAiTargetJob(
    'ai-job-lease',
    'central-dispatch',
    'attempt-1',
    'fence-1',
    MODEL_CANDIDATES[modelIds[0]].providerId,
    modelIds[0],
  );
}

async function assignWorker(
  workerInstanceId: string,
  attemptId: string,
  fencingToken: string,
  modelId: CandidateModelId,
): Promise<Response> {
  return fetch(`${baseUrl}/api/internal/work/ai-target/ai-job-lease`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${internalToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      workerInstanceId,
      attemptId,
      fencingToken,
      providerId: MODEL_CANDIDATES[modelId].providerId,
      modelId,
    }),
  });
}

async function submitLateFailure(
  workerInstanceId: string,
  attemptId: string,
  fencingToken: string,
  modelId: CandidateModelId,
): Promise<Response> {
  return fetch(`${baseUrl}/api/internal/results/ai-target/ai-job-lease`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${internalToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      workerInstanceId,
      attemptId,
      fencingToken,
      providerId: MODEL_CANDIDATES[modelId].providerId,
      modelId,
      error: { name: 'WorkerCrash', message: 'The worker no longer owns this lease.' },
    }),
  });
}

async function renewLease(
  workerInstanceId: string,
  attemptId: string,
  fencingToken: string,
): Promise<Response> {
  return fetch(
    `${baseUrl}/api/internal/work/ai-target/ai-job-lease/lease`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${internalToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ workerInstanceId, attemptId, fencingToken }),
    },
  );
}

describe('distributed AI lease expiry and recovery', () => {
  beforeAll(async () => {
    enableFakeModels();
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'rac-ai-lease-'));
    ledgerPath = join(temporaryDirectory, 'ledger.sqlite');
    runtime = createRuntime();
    await openRuntime();
    createAnalysis();
  });

  afterAll(async () => {
    if (server && ledger) await closeRuntime();
    restoreFakeModels();
    rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it('recovers crashed workers across restarts, fences late results, and terminalizes after three attempts', async () => {
    const firstAssignment = await assignWorker(
      'ai-worker-1',
      'attempt-1',
      'fence-1',
      modelIds[0],
    );
    expect(firstAssignment.status).toBe(200);
    const firstWork = await firstAssignment.json() as { leaseTtlMs: number };
    expect(firstWork.leaseTtlMs).toBe(1_000);

    const initialLeaseExpiry = ledger.getAiTargetJobPayload('ai-job-lease')?.leaseExpiresAt;
    expect(initialLeaseExpiry).not.toBeNull();
    const renewal = await renewLease('ai-worker-1', 'attempt-1', 'fence-1');
    expect(renewal.status).toBe(200);
    const renewedLease = await renewal.json() as { leaseExpiresAt: number };
    expect(renewedLease.leaseExpiresAt).toBeGreaterThan(initialLeaseExpiry ?? 0);
    const firstLeaseExpiry = renewedLease.leaseExpiresAt;
    await closeRuntime();

    runtime = createRuntime();
    await openRuntime();
    const coordinator = new DistributedProjectAnalysis(ledger, runtime, environment);
    await new Promise((resolve) => setTimeout(
      resolve,
      Math.max(0, firstLeaseExpiry - Date.now() + 1),
    ));
    await expect(submitLateFailure(
      'ai-worker-1',
      'attempt-1',
      'fence-1',
      modelIds[0],
    )).resolves.toMatchObject({ status: 409 });
    const reapedFirst = await coordinator.reapExpiredAiTargets(
      Date.now(),
    );
    expect(reapedFirst).toEqual([]);
    expect(queuedAiTargets).toHaveLength(1);
    const secondAttempt = queuedAiTargets[0];
    expect(secondAttempt.modelId).not.toBe(modelIds[0]);
    expect(ledger.getAiTargetJobPayload('ai-job-lease')).toMatchObject({
      status: 'in_progress',
      attemptCount: 2,
      attemptedModelIds: [modelIds[0], secondAttempt.modelId],
      activeAttemptId: secondAttempt.attemptId,
      fencingToken: secondAttempt.fencingToken,
    });

    await closeRuntime();
    runtime = createRuntime();
    await openRuntime();
    expect(ledger.getAiTargetJobPayload('ai-job-lease')).toMatchObject({
      attemptCount: 2,
      activeAttemptId: secondAttempt.attemptId,
      fencingToken: secondAttempt.fencingToken,
    });
    const secondAssignment = await assignWorker(
      'ai-worker-2',
      secondAttempt.attemptId,
      secondAttempt.fencingToken,
      secondAttempt.modelId as CandidateModelId,
    );
    expect(secondAssignment.status).toBe(200);
    await expect(submitLateFailure(
      'ai-worker-1',
      'attempt-1',
      'fence-1',
      modelIds[0],
    )).resolves.toMatchObject({ status: 409 });

    const secondLeaseExpiry = ledger.getAiTargetJobPayload('ai-job-lease')?.leaseExpiresAt;
    expect(secondLeaseExpiry).not.toBeNull();
    const reapedSecond = await new DistributedProjectAnalysis(
      ledger,
      runtime,
      environment,
    ).reapExpiredAiTargets((secondLeaseExpiry ?? 0) + 1);
    expect(reapedSecond).toEqual([]);
    expect(queuedAiTargets).toHaveLength(1);
    const thirdAttempt = queuedAiTargets[0];
    expect(thirdAttempt.modelId).not.toBe(secondAttempt.modelId);
    expect(thirdAttempt.modelId).not.toBe(modelIds[0]);
    expect(ledger.getAiTargetJobPayload('ai-job-lease')).toMatchObject({
      attemptCount: 3,
      attemptedModelIds: [modelIds[0], secondAttempt.modelId, thirdAttempt.modelId],
    });

    const thirdAssignment = await assignWorker(
      'ai-worker-3',
      thirdAttempt.attemptId,
      thirdAttempt.fencingToken,
      thirdAttempt.modelId as CandidateModelId,
    );
    expect(thirdAssignment.status).toBe(200);
    const thirdLeaseExpiry = ledger.getAiTargetJobPayload('ai-job-lease')?.leaseExpiresAt;
    expect(thirdLeaseExpiry).not.toBeNull();
    const terminalized = await new DistributedProjectAnalysis(
      ledger,
      runtime,
      environment,
    ).reapExpiredAiTargets((thirdLeaseExpiry ?? 0) + 1);
    expect(terminalized).toEqual(['analysis-lease']);
    expect(ledger.getAiTargetJobPayload('ai-job-lease')).toMatchObject({
      status: 'cannot_be_assessed',
      attemptCount: 3,
      attemptedModelIds: [modelIds[0], secondAttempt.modelId, thirdAttempt.modelId],
      activeAttemptId: null,
      leaseExpiresAt: null,
    });
    await expect(submitLateFailure(
      'ai-worker-3',
      thirdAttempt.attemptId,
      thirdAttempt.fencingToken,
      thirdAttempt.modelId as CandidateModelId,
    )).resolves.toMatchObject({ status: 409 });

    await closeRuntime();
    runtime = createRuntime();
    await openRuntime();
    expect(ledger.getAiTargetJobPayload('ai-job-lease')).toMatchObject({
      status: 'cannot_be_assessed',
      attemptCount: 3,
      activeAttemptId: null,
      leaseExpiresAt: null,
    });
    expect(await new DistributedProjectAnalysis(
      ledger,
      runtime,
      environment,
    ).reapExpiredAiTargets()).toEqual([]);
    expect(queuedAiTargets).toHaveLength(0);
  });
});
