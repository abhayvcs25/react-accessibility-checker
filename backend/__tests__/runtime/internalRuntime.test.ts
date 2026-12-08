import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BatchLedger } from '../../src/ai/batchLedger.js';
import { createInternalRuntimeRouter } from '../../src/routes/internalRuntime.js';

let temporaryDirectory: string;
let ledger: BatchLedger;
let server: Server;
let baseUrl: string;

beforeEach(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), 'rac-runtime-'));
  ledger = new BatchLedger({
    filePath: join(temporaryDirectory, 'ledger.sqlite'),
  });
  const app = express();
  app.use(express.json());
  app.use(createInternalRuntimeRouter({
    ibmQueue: {} as never,
    aiQueue: {} as never,
    ibmArtifactQueue: {} as never,
    enqueueStub: async () => ({ jobId: 'stub-job' }),
    enqueueIbmArtifact: async (payload) => ({ jobId: payload.ibmJobId }),
    close: async () => undefined,
  }, ledger, 't'.repeat(32)));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Server did not bind.');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  ledger.close();
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe('internal runtime transport', () => {
  it('requires worker authentication and returns bounded payload metadata', async () => {
    const unauthorized = await fetch(`${baseUrl}/api/internal/work/ibm/job-1`);
    expect(unauthorized.status).toBe(401);

    const authorized = await fetch(`${baseUrl}/api/internal/work/ibm/job-1`, {
      headers: { authorization: `Bearer ${'t'.repeat(32)}` },
    });
    expect(authorized.status).toBe(200);
    await expect(authorized.json()).resolves.toEqual({
      kind: 'ibm',
      jobId: 'job-1',
      payloadLimitBytes: 4096,
    });
  });

  it('accepts a stub result once and rejects duplicate/late submission', async () => {
    const headers = {
      authorization: `Bearer ${'t'.repeat(32)}`,
      'content-type': 'application/json',
    };
    const body = {
      kind: 'ibm',
      jobId: 'job-1',
      attemptId: 'attempt-1',
      fencingToken: 'fence-1',
      workerInstanceId: 'ibm-1',
      status: 'succeeded',
    };
    const first = await fetch(`${baseUrl}/api/internal/results/ibm/job-1`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(first.status).toBe(200);

    const duplicate = await fetch(`${baseUrl}/api/internal/results/ibm/job-1`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(duplicate.status).toBe(409);
  });

  it('fetches and persists a real IBM artifact result with fencing', async () => {
    ledger.createAnalysis({
      analysisId: 'analysis-ibm',
      projectId: 'project-ibm',
      mode: 'distributed',
      targetCeiling: 100,
    });
    ledger.createArtifact({
      artifactId: 'artifact-ibm',
      analysisId: 'analysis-ibm',
      filePath: 'src/Page.html',
      html: '<main><img></main>',
      payloadHash: 'a'.repeat(64),
      inputKind: 'native-html',
      shellKind: 'user-html',
      rootKind: 'native-html',
      ibmStatus: 'queued',
      sourceMapping: 'unavailable',
    });
    ledger.createIbmArtifactJob({
      ibmJobId: 'ibm-job',
      analysisId: 'analysis-ibm',
      artifactId: 'artifact-ibm',
      fencingToken: 'fence-ibm',
    });
    const headers = {
      authorization: `Bearer ${'t'.repeat(32)}`,
      'content-type': 'application/json',
    };
    const work = await fetch(`${baseUrl}/api/internal/work/ibm-artifact/ibm-job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workerInstanceId: 'ibm-worker-1',
        fencingToken: 'fence-ibm',
      }),
    });
    expect(work.status).toBe(200);
    await expect(work.json()).resolves.toMatchObject({
      ibmJobId: 'ibm-job',
      artifactId: 'artifact-ibm',
      html: '<main><img></main>',
    });

    const result = await fetch(`${baseUrl}/api/internal/results/ibm-artifact/ibm-job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workerInstanceId: 'ibm-worker-1',
        fencingToken: 'fence-ibm',
        status: 'succeeded',
        summary: {
          total: 1,
          violations: 1,
          potentialViolations: 0,
          recommendations: 0,
          potentialRecommendations: 0,
          manual: 0,
        },
        issues: [{
          ruleId: 'WCAG20_Img_HasAlt',
          level: 'violation',
          message: 'Alternative text is required.',
          path: '/html[1]/body[1]/main[1]/img[1]',
          snippet: '<img>',
        }],
      }),
    });
    expect(result.status).toBe(200);
    expect(ledger.getIbmArtifactJobPayload('ibm-job')?.status).toBe('succeeded');

    const duplicate = await fetch(`${baseUrl}/api/internal/results/ibm-artifact/ibm-job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workerInstanceId: 'ibm-worker-1',
        fencingToken: 'fence-ibm',
        status: 'failed',
      }),
    });
    expect(duplicate.status).toBe(409);
  });

  it('persists AI worker failures as terminal job outcomes', async () => {
    ledger.createAnalysis({
      analysisId: 'analysis-ai',
      projectId: 'project-ai',
      mode: 'distributed',
      targetCeiling: 100,
    });
    ledger.createTarget({
      targetId: 'target-ai',
      analysisId: 'analysis-ai',
      projectId: 'project-target',
      targetKind: 'button',
      filePath: 'src/App.tsx',
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 20,
      sourceExcerpt: '<button>Save</button>',
    });
    ledger.setTargetRuleEligibility({
      analysisId: 'analysis-ai',
      targetId: 'target-ai',
      ruleId: 'BUTTON-PURPOSE-CLARITY',
      status: 'eligible',
    });
    ledger.createAiTargetJob({
      aiJobId: 'ai-job',
      analysisId: 'analysis-ai',
      targetId: 'target-ai',
      ruleIds: ['BUTTON-PURPOSE-CLARITY'],
      providerId: 'groq',
      modelId: 'openai/gpt-oss-120b',
      requestPayload: {},
    });
    ledger.claimAiTargetJob(
      'ai-job',
      'central-dispatch',
      'attempt-ai',
      'fence-ai',
      'groq',
      'openai/gpt-oss-120b',
    );
    const headers = {
      authorization: `Bearer ${'t'.repeat(32)}`,
      'content-type': 'application/json',
    };
    const work = await fetch(`${baseUrl}/api/internal/work/ai-target/ai-job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workerInstanceId: 'ai-worker-1',
        attemptId: 'attempt-ai',
        fencingToken: 'fence-ai',
        providerId: 'groq',
        modelId: 'openai/gpt-oss-120b',
      }),
    });
    expect(work.status).toBe(200);

    const response = await fetch(`${baseUrl}/api/internal/results/ai-target/ai-job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workerInstanceId: 'ai-worker-1',
        attemptId: 'attempt-ai',
        fencingToken: 'fence-ai',
        providerId: 'groq',
        modelId: 'openai/gpt-oss-120b',
        error: { name: 'Error', message: 'Provider request failed.' },
      }),
    });

    expect(response.status).toBe(200);
    expect(ledger.getAiTargetJobPayload('ai-job')?.status).toBe('failed');
    expect(ledger.getDistributedJobCounts('analysis-ai').ai.failed).toBe(1);
  });

  it('assigns a centrally claimed AI attempt once without incrementing its model history', async () => {
    ledger.createAnalysis({
      analysisId: 'analysis-ai-assignment',
      projectId: 'project-ai-assignment',
      mode: 'distributed',
      targetCeiling: 100,
    });
    ledger.createTarget({
      targetId: 'target-ai-assignment',
      analysisId: 'analysis-ai-assignment',
      projectId: 'project-target-assignment',
      targetKind: 'button',
      filePath: 'src/App.tsx',
      sourceExcerpt: '<button>Save</button>',
    });
    ledger.setTargetRuleEligibility({
      analysisId: 'analysis-ai-assignment',
      targetId: 'target-ai-assignment',
      ruleId: 'BUTTON-PURPOSE-CLARITY',
      status: 'eligible',
    });
    ledger.setTargetRuleEligibility({
      analysisId: 'analysis-ai-assignment',
      targetId: 'target-ai-assignment',
      ruleId: 'BUTTON-NAME-AMBIGUITY',
      status: 'eligible',
    });
    ledger.createAiTargetJob({
      aiJobId: 'ai-assignment-job',
      analysisId: 'analysis-ai-assignment',
      targetId: 'target-ai-assignment',
      ruleIds: ['BUTTON-PURPOSE-CLARITY', 'BUTTON-NAME-AMBIGUITY'],
      providerId: 'groq',
      modelId: 'openai/gpt-oss-120b',
      requestPayload: {},
    });
    ledger.claimAiTargetJob(
      'ai-assignment-job',
      'central-dispatch',
      'attempt-assignment',
      'fence-assignment',
      'groq',
      'openai/gpt-oss-120b',
    );
    const headers = {
      authorization: `Bearer ${'t'.repeat(32)}`,
      'content-type': 'application/json',
    };
    const assignmentBody = {
      workerInstanceId: 'ai-worker-1',
      attemptId: 'attempt-assignment',
      fencingToken: 'fence-assignment',
      providerId: 'groq',
      modelId: 'openai/gpt-oss-120b',
    };
    const work = await fetch(
      `${baseUrl}/api/internal/work/ai-target/ai-assignment-job`,
      { method: 'POST', headers, body: JSON.stringify(assignmentBody) },
    );

    expect(work.status).toBe(200);
    await expect(work.json()).resolves.toMatchObject({
      aiJobId: 'ai-assignment-job',
      targetId: 'target-ai-assignment',
      request: {},
    });
    const outcome = ledger.getDistributedAiOutcomeRecords(
      'analysis-ai-assignment',
    )[0];
    expect(outcome).toMatchObject({
      attemptCount: 1,
      attemptedModelIds: ['openai/gpt-oss-120b'],
    });

    const duplicate = await fetch(
      `${baseUrl}/api/internal/work/ai-target/ai-assignment-job`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...assignmentBody,
          workerInstanceId: 'ai-worker-2',
        }),
      },
    );
    expect(duplicate.status).toBe(409);
    expect(ledger.getAiTargetJobPayload('ai-assignment-job')?.status).toBe('in_progress');

    const completion = {
      results: ['BUTTON-PURPOSE-CLARITY', 'BUTTON-NAME-AMBIGUITY'].map((ruleId) => ({
        targetId: 'target-ai-assignment',
        ruleId,
        result: 'incomplete',
        reason: 'Deterministic fake-provider result.',
        evidenceRefs: [],
      })),
    };
    const staleResult = await fetch(
      `${baseUrl}/api/internal/results/ai-target/ai-assignment-job`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...assignmentBody,
          fencingToken: 'stale-fence-token',
          completion: { status: 'complete', text: JSON.stringify(completion) },
        }),
      },
    );
    expect(staleResult.status).toBe(409);
    await expect(staleResult.json()).resolves.toMatchObject({
      code: 'AI_TARGET_RESULT_STALE_ASSIGNMENT',
    });

    const result = await fetch(
      `${baseUrl}/api/internal/results/ai-target/ai-assignment-job`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...assignmentBody,
          completion: { status: 'complete', text: JSON.stringify(completion) },
        }),
      },
    );

    expect(result.status).toBe(200);
    expect(ledger.getAiTargetJobPayload('ai-assignment-job')?.status).toBe('succeeded');
    expect(ledger.getTargetAssessmentStatus('ai-assignment-job')).toBe('insufficient_context');
    expect(ledger.getDistributedAiOutcomeRecords('analysis-ai-assignment')[0]?.results)
      .toHaveLength(2);

    const duplicateResult = await fetch(
      `${baseUrl}/api/internal/results/ai-target/ai-assignment-job`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...assignmentBody,
          completion: { status: 'complete', text: JSON.stringify(completion) },
        }),
      },
    );
    expect(duplicateResult.status).toBe(409);
    await expect(duplicateResult.json()).resolves.toMatchObject({
      code: 'AI_TARGET_RESULT_ALREADY_RECORDED',
    });

    ledger.close();
    ledger = new BatchLedger({
      filePath: join(temporaryDirectory, 'ledger.sqlite'),
    });
    const recovered = ledger.getDistributedAiOutcomeRecords(
      'analysis-ai-assignment',
    )[0];
    expect(recovered).toMatchObject({
      jobId: 'ai-assignment-job',
      status: 'succeeded',
      providerId: 'groq',
      modelId: 'openai/gpt-oss-120b',
      attemptCount: 1,
      attemptedModelIds: ['openai/gpt-oss-120b'],
      results: [
        { ruleId: 'BUTTON-NAME-AMBIGUITY', status: 'insufficient_context' },
        { ruleId: 'BUTTON-PURPOSE-CLARITY', status: 'insufficient_context' },
      ],
    });
    expect(ledger.getTargetAssessmentStatus('ai-assignment-job'))
      .toBe('insufficient_context');
  });

  it('records target rule evidence references at AI job creation so a real verdict with evidence is accepted', async () => {
    ledger.createAnalysis({
      analysisId: 'analysis-ai-evidence',
      projectId: 'project-ai-evidence',
      mode: 'distributed',
      targetCeiling: 100,
    });
    ledger.createTarget({
      targetId: 'target-ai-evidence',
      analysisId: 'analysis-ai-evidence',
      projectId: 'project-target-evidence',
      targetKind: 'button',
      filePath: 'src/App.tsx',
      sourceExcerpt: '<button>Save</button>',
    });
    ledger.createAiTargetJob({
      aiJobId: 'ai-job-evidence',
      analysisId: 'analysis-ai-evidence',
      targetId: 'target-ai-evidence',
      ruleIds: ['BUTTON-PURPOSE-CLARITY'],
      providerId: 'groq',
      modelId: 'openai/gpt-oss-120b',
      requestPayload: {},
      evidenceRefIds: ['ev-target', 'ev-label'],
    });
    ledger.claimAiTargetJob(
      'ai-job-evidence',
      'ai-worker-1',
      'attempt-evidence',
      'fence-evidence',
      'groq',
      'openai/gpt-oss-120b',
    );
    const headers = {
      authorization: `Bearer ${'t'.repeat(32)}`,
      'content-type': 'application/json',
    };
    const completion = {
      status: 'complete',
      text: JSON.stringify({
        results: [{
          targetId: 'target-ai-evidence',
          ruleId: 'BUTTON-PURPOSE-CLARITY',
          result: 'violation',
          message: 'Button label does not convey its purpose.',
          evidenceRefs: ['ev-target', 'ev-label'],
        }],
      }),
    };
    const result = await fetch(
      `${baseUrl}/api/internal/results/ai-target/ai-job-evidence`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workerInstanceId: 'ai-worker-1',
          attemptId: 'attempt-evidence',
          fencingToken: 'fence-evidence',
          providerId: 'groq',
          modelId: 'openai/gpt-oss-120b',
          completion,
        }),
      },
    );

    expect(result.status).toBe(200);
    expect(ledger.getAiTargetJobPayload('ai-job-evidence')?.status).toBe('succeeded');
    expect(ledger.getTargetAssessmentStatus('ai-job-evidence')).toBe('potential_issue');
    expect(ledger.getDistributedAiOutcomeRecords('analysis-ai-evidence')[0]?.results)
      .toMatchObject([
        {
          ruleId: 'BUTTON-PURPOSE-CLARITY',
          status: 'potential_issue',
          evidenceRefIds: ['ev-label', 'ev-target'],
        },
      ]);
  });
});
