import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BatchLedger } from '../../src/ai/batchLedger.js';
import { createProviderRegistry, type ProviderRegistry } from '../../src/ai/providerRegistry.js';
import type { ProviderCompletion, ProviderRequest } from '../../src/ai/contracts.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createAnalysisLifecycleRouter } from '../../src/routes/analysisLifecycle.js';
import { createAnalyzeProjectRouter } from '../../src/routes/analyzeProject.js';
import type { IbmArtifactPayload, QueueRuntime } from '../../src/runtime/queueRuntime.js';
import { DistributedProjectAnalysis } from '../../src/services/distributedProjectAnalysis.js';

let temporaryDirectory: string;
let ledger: BatchLedger;
let coordinator: DistributedProjectAnalysis;
let server: Server;
let baseUrl: string;
let queuedIbm: IbmArtifactPayload[];
let queuedAi: Array<{ analysisId: string; targetId: string }>;

const providerEnvironment: NodeJS.ProcessEnv = {
  RAC_CONTEXTUAL_AI_ENABLED: 'true',
  GROQ_API_KEY: 'test-groq-secret-placeholder',
  AI_WORKER_MODEL_IDS: 'openai/gpt-oss-20b',
};

function createTestProviderRegistry(
  complete: (request: ProviderRequest) => Promise<ProviderCompletion> = async (request) => ({
    providerId: 'groq',
    modelId: request.modelId,
    providerRequestId: 'fix-prompt-test',
    finishReason: 'stop',
    usage: {
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      source: 'provider',
    },
    status: 'complete',
    text: 'Mocked actionable accessibility remediation prompt.',
  }),
): ProviderRegistry {
  const registry = createProviderRegistry(providerEnvironment);
  return {
    getAdapter: (providerId) => providerId === 'groq'
      ? {
          providerId: 'groq',
          complete,
        }
      : null,
    getModelStatus: (modelId) => registry.getModelStatus(modelId),
    assertWorkerAssignment: (modelId, capabilities) =>
      registry.assertWorkerAssignment(modelId, capabilities),
  };
}

function createRuntime(): QueueRuntime {
  return {
    ibmQueue: {} as never,
    ibmArtifactQueue: {} as never,
    aiQueue: {} as never,
    aiTargetQueue: {} as never,
    enqueueStub: async () => ({ jobId: 'stub' }),
    enqueueIbmArtifact: async (payload) => {
      queuedIbm.push(payload);
      return { jobId: payload.ibmJobId };
    },
    enqueueAiTarget: async (payload) => {
      queuedAi.push({ analysisId: payload.analysisId, targetId: payload.targetId });
      return { jobId: payload.attemptId };
    },
    close: async () => undefined,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(createAnalyzeProjectRouter({
    assessmentMode: 'distributed',
    distributedAnalysis: coordinator,
  }));
  app.use(createAnalysisLifecycleRouter(ledger, coordinator));
  app.use(errorHandler);
  server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

beforeEach(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), 'rac-analysis-lifecycle-'));
  ledger = new BatchLedger({ filePath: join(temporaryDirectory, 'ledger.sqlite') });
  queuedIbm = [];
  queuedAi = [];
  coordinator = new DistributedProjectAnalysis(
    ledger,
    createRuntime(),
    providerEnvironment,
    createTestProviderRegistry(),
  );
  await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  ledger.close();
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe('distributed project analysis lifecycle', () => {
  it('polls queued/running/partial states and retrieves the durable report after restart', async () => {
    const form = new FormData();
    form.append(
      'files',
      new Blob(['<!doctype html><html lang="en"><body><main><h1>Page</h1></main></body></html>']),
      'public/index.html',
    );
    form.append(
      'files',
      new Blob(['<!doctype html><html lang="en"><body><main><h1>About</h1></main></body></html>']),
      'public/about.html',
    );
    const acceptedResponse = await fetch(`${baseUrl}/api/analyze-project`, {
      method: 'POST',
      body: form,
    });

    expect(acceptedResponse.status).toBe(202);
    const accepted = await acceptedResponse.json() as {
      analysisId: string;
      statusUrl: string;
      reportUrl: string;
    };
    expect(queuedIbm).toHaveLength(2);
    expect(queuedAi).toHaveLength(0);
    expect(accepted.statusUrl).toBe(`/api/analyses/${accepted.analysisId}/status`);

    const queuedStatus = await fetch(`${baseUrl}${accepted.statusUrl}`);
    expect(queuedStatus.status).toBe(200);
    expect(await queuedStatus.json()).toMatchObject({
      analysisId: accepted.analysisId,
      status: 'in_progress',
      counts: {
        ibm: { total: 2, queued: 2, running: 0, completed: 0, failed: 0 },
      },
    });

    const job = queuedIbm[0]!;
    ledger.claimIbmArtifactJob(job.ibmJobId, 'ibm-test-worker', job.fencingToken);
    expect(await coordinator.getStatus(accepted.analysisId)).toMatchObject({
      counts: { ibm: { queued: 1, running: 1 } },
    });
    const summary = {
      total: 2,
      violations: 1,
      potentialViolations: 0,
      recommendations: 1,
      potentialRecommendations: 0,
      manual: 0,
    };
    ledger.recordIbmArtifactResult(
      job.ibmJobId,
      job.fencingToken,
      'succeeded',
      summary,
      [],
    );
    await coordinator.onIbmResult(accepted.analysisId, job.artifactId, {
      status: 'succeeded',
      summary,
      issues: [],
    });
    const failedJob = queuedIbm[1]!;
    ledger.claimIbmArtifactJob(
      failedJob.ibmJobId,
      'ibm-test-worker-2',
      failedJob.fencingToken,
    );
    ledger.recordIbmArtifactResult(
      failedJob.ibmJobId,
      failedJob.fencingToken,
      'failed',
      { error: 'IBM scan failed for this artifact.' },
      [],
    );
    await coordinator.onIbmResult(accepted.analysisId, failedJob.artifactId, {
      status: 'failed',
    });

    const reportResponse = await fetch(`${baseUrl}${accepted.reportUrl}`);
    expect(reportResponse.status).toBe(200);
    const report = await reportResponse.json();
    expect(report.ibm.summary).toEqual(summary);
    expect(report.ibm.scanCount).toBe(1);
    expect(report.ibm.status).toBe('partial');
    expect(report.ibm.artifacts.find((artifact: { ibmStatus: string }) =>
      artifact.ibmStatus === 'scanned').summary).toEqual(summary);
    expect(report.ibm.artifacts.find((artifact: { ibmStatus: string }) =>
      artifact.ibmStatus === 'error').summary).toEqual({
        total: 0,
        violations: 0,
        potentialViolations: 0,
        recommendations: 0,
        potentialRecommendations: 0,
        manual: 0,
      });
    expect(report.advisoryReport.status).toBe('not_run');
    const fixPromptResponse = await fetch(
      `${baseUrl}/api/analyses/${accepted.analysisId}/fix-prompt`,
      { method: 'POST' },
    );
    expect(fixPromptResponse.status).toBe(200);
    expect(await fixPromptResponse.json()).toMatchObject({
      analysisId: accepted.analysisId,
      source: 'deterministic',
      fallbackReason: expect.stringContaining('has not completed'),
      prompt: expect.stringContaining('Confirmed IBM violations'),
    });

    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    ledger.close();
    ledger = new BatchLedger({ filePath: join(temporaryDirectory, 'ledger.sqlite') });
    coordinator = new DistributedProjectAnalysis(ledger, createRuntime());

    const restartedStatus = await coordinator.getStatus(accepted.analysisId);
    const restartedReport = await coordinator.getReport(accepted.analysisId);
    expect(restartedStatus?.status).toBe('partial');
    expect(restartedReport?.ibm.summary).toEqual(summary);
    await startServer();
  });

  it('rejects unknown analysis IDs instead of returning a success-shaped empty report', async () => {
    const response = await fetch(`${baseUrl}/api/analyses/missing/status`);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Analysis was not found.',
    });
  });

  it('queues persisted eligible targets only after the run-ai endpoint is requested', async () => {
    const form = new FormData();
    form.append('runAi', 'false');
    form.append(
      'files',
      new Blob([
        'export const App = () => (<main><img src="/product.png" /><button>Save item</button></main>);',
      ]),
      'src/App.tsx',
    );
    const acceptedResponse = await fetch(`${baseUrl}/api/analyze-project`, {
      method: 'POST',
      body: form,
    });
    expect(acceptedResponse.status).toBe(202);
    const accepted = await acceptedResponse.json() as { analysisId: string };
    expect(queuedAi).toHaveLength(0);

    for (const [index, job] of [...queuedIbm].entries()) {
      ledger.claimIbmArtifactJob(job.ibmJobId, `ibm-stage-one-${index}`, job.fencingToken);
      ledger.recordIbmArtifactResult(job.ibmJobId, job.fencingToken, 'succeeded', {}, []);
      await coordinator.onIbmResult(accepted.analysisId, job.artifactId, {
        status: 'succeeded',
        summary: {},
        issues: [],
      });
    }

    const beforeRun = await coordinator.getStatus(accepted.analysisId);
    expect(beforeRun?.aiRunRequested).toBe(false);
    expect(beforeRun?.targets.extracted).toBe(2);
    expect(beforeRun?.targets.eligible).toBe(1);
    expect(queuedAi).toHaveLength(0);

    const runResponse = await fetch(
      `${baseUrl}/api/analyses/${accepted.analysisId}/run-ai`,
      { method: 'POST' },
    );
    expect(runResponse.status).toBe(202);
    expect(await runResponse.json()).toMatchObject({
      analysisId: accepted.analysisId,
      status: { aiRunRequested: true, phase: 'ai' },
    });
    expect(queuedAi).toHaveLength(1);
    expect(ledger.getDistributedJobCounts(accepted.analysisId).ai.total).toBe(
      queuedAi.length,
    );
  });

  it('uses the eligible mocked model for a completed AI fix prompt', async () => {
    const form = new FormData();
    form.append(
      'files',
      new Blob(['<!doctype html><html lang="en"><body><main><h1>Page</h1></main></body></html>']),
      'public/index.html',
    );
    const acceptedResponse = await fetch(`${baseUrl}/api/analyze-project`, {
      method: 'POST',
      body: form,
    });
    const accepted = await acceptedResponse.json() as { analysisId: string };
    for (const [index, job] of [...queuedIbm].entries()) {
      ledger.claimIbmArtifactJob(job.ibmJobId, `ibm-prompt-${index}`, job.fencingToken);
      ledger.recordIbmArtifactResult(job.ibmJobId, job.fencingToken, 'succeeded', {}, []);
      await coordinator.onIbmResult(accepted.analysisId, job.artifactId, {
        status: 'succeeded',
        summary: {},
        issues: [],
      });
    }

    const stored = ledger.getDistributedAnalysisReport(accepted.analysisId);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      throw new Error('Expected the persisted report draft.');
    }
    const draft = stored as unknown as {
      aiRunRequested?: boolean;
      finalReport: {
        advisoryReport: { status: string; assessmentGroups: unknown[] };
        ibm: { artifacts: Array<{ issues: unknown[] }> };
      };
    };
    draft.aiRunRequested = true;
    draft.finalReport.advisoryReport.status = 'completed';
    draft.finalReport.advisoryReport.assessmentGroups = [{
      ruleId: 'BUTTON-PURPOSE-CLARITY',
      sourceLocation: {
        file: 'src/App.tsx',
        startLine: 12,
        startColumn: 4,
        endLine: 12,
        endColumn: 20,
      },
      assessments: [{
        status: 'potential_issue',
        explanation: 'The button name may not describe its action.',
      }],
    }];
    draft.finalReport.ibm.artifacts[0]!.issues = [{
      ruleId: 'IMG-ALT-RELEVANCE',
      level: 'violation',
      message: 'Image alternative text is missing.',
      path: 'src/App.tsx',
      snippet: '<img src="logo.png">',
      inputKind: 'static-projection',
      sourceMapping: 'available',
      sourceLocation: {
        file: 'src/App.tsx',
        startLine: 5,
        startColumn: 2,
        endLine: 5,
        endColumn: 20,
      },
    }];
    ledger.saveDistributedAnalysisReport(
      accepted.analysisId,
      JSON.parse(JSON.stringify(draft)),
    );

    const response = await fetch(
      `${baseUrl}/api/analyses/${accepted.analysisId}/fix-prompt`,
      { method: 'POST' },
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      source: 'ai',
      prompt: 'Mocked actionable accessibility remediation prompt.',
    });

    const failingCoordinator = new DistributedProjectAnalysis(
      ledger,
      createRuntime(),
      providerEnvironment,
      createTestProviderRegistry(async () => {
        throw new Error('Mock provider timeout.');
      }),
    );
    await expect(failingCoordinator.getFixPrompt(accepted.analysisId)).resolves.toMatchObject({
      source: 'deterministic',
      fallbackReason: expect.stringContaining('unavailable'),
      prompt: expect.stringContaining('Confirmed IBM violations'),
    });
  });
});
