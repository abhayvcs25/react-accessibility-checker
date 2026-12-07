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

    const response = await fetch(`${baseUrl}/api/internal/results/ai-target/ai-job`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${'t'.repeat(32)}`,
        'content-type': 'application/json',
      },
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
});
