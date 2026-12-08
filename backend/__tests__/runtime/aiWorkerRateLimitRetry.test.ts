import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderRequestError } from '../../src/ai/contracts.js';
import { MODEL_CANDIDATES } from '../../src/ai/config.js';

type WorkerProcessor = (job: {
  id: string;
  data: {
    kind: 'ai';
    aiJobId: string;
    analysisId: string;
    targetId: string;
    attemptId: string;
    fencingToken: string;
    providerId: string;
    modelId: string;
  };
}) => Promise<unknown>;

const mocks = vi.hoisted(() => ({
  processor: null as WorkerProcessor | null,
  complete: vi.fn(),
  eval: vi.fn().mockResolvedValue(0),
  set: vi.fn().mockResolvedValue('OK'),
  del: vi.fn().mockResolvedValue(1),
  pttl: vi.fn().mockResolvedValue(-2),
  quit: vi.fn().mockResolvedValue('OK'),
}));

vi.mock('bullmq', () => ({
  Queue: vi.fn(() => ({
    add: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  })),
  Worker: vi.fn((_name: string, processor: WorkerProcessor) => {
    mocks.processor = processor;
    return {
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
  }),
}));

vi.mock('ioredis', () => ({
  Redis: vi.fn(() => ({
    eval: mocks.eval,
    set: mocks.set,
    del: mocks.del,
    pttl: mocks.pttl,
    quit: mocks.quit,
  })),
}));

vi.mock('../../src/ai/providerRegistry.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/ai/providerRegistry.js')>();
  return {
    ...actual,
    createProviderRegistry: () => ({
      assertWorkerAssignment: vi.fn(),
      getModelStatus: (modelId: keyof typeof MODEL_CANDIDATES) => ({
        status: 'ready' as const,
        model: MODEL_CANDIDATES[modelId],
      }),
      getAdapter: () => ({
        providerId: 'groq',
        complete: mocks.complete,
      }),
    }),
  };
});

import { runAiTargetWorker } from '../../src/runtime/queueRuntime.js';

describe('AI target worker 429 retry and metadata preservation', () => {
  let server: Server | null = null;

  afterEach(async () => {
    vi.clearAllMocks();
    mocks.processor = null;
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close((err) => (err ? reject(err) : resolve()));
      });
      server = null;
    }
  });

  it('waits Retry-After and retries the same model/attempt on 429 before succeeding', async () => {
    const submittedPayloads: Array<Record<string, unknown>> = [];
    const app = express();
    app.use(express.json());
    app.post('/api/internal/work/ai-target/:jobId', (_req, res) => {
      res.status(200).json({
        aiJobId: 'ai-job-429',
        analysisId: 'analysis-429',
        targetId: 'target-1',
        attemptId: 'attempt-1',
        fencingToken: 'fence-1',
        providerId: 'groq',
        modelId: 'qwen/qwen3.8-27b',
        leaseTtlMs: 30_000,
        request: {
          providerId: 'groq',
          modelId: 'qwen/qwen3.8-27b',
          maxOutputTokens: 978,
          timeoutMs: 10_000,
          messages: [{ role: 'user', content: 'Assess button' }],
          responseSchema: { name: 'a11y', strict: true, schema: {} },
        },
      });
    });
    app.post('/api/internal/work/ai-target/:jobId/lease', (_req, res) => {
      res.status(200).json({ renewed: true });
    });
    app.post('/api/internal/results/ai-target/:jobId', (req, res) => {
      submittedPayloads.push(req.body as Record<string, unknown>);
      res.status(200).json({ accepted: true });
    });

    server = createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address() as AddressInfo;
    const backendUrl = `http://127.0.0.1:${addr.port}`;

    mocks.complete
      .mockRejectedValueOnce(
        new ProviderRequestError('Rate limit reached', {
          providerId: 'groq',
          kind: 'rate_limited',
          retryable: true,
          statusCode: 429,
          providerCode: 'rate_limit_exceeded',
          retryAfterMs: 2_000,
          providerRequestId: 'req-429-1',
        }),
      )
      .mockResolvedValueOnce({
        status: 'complete',
        text: '{"results":[]}',
        providerRequestId: 'req-ok-2',
        usage: { inputTokens: 10, outputTokens: 5, source: 'provider' },
      });

    const worker = await runAiTargetWorker({
      redisUrl: 'redis://test',
      kind: 'ai',
      backendUrl,
      internalToken: 'x'.repeat(32),
      workerInstanceId: 'ai-worker-test',
      aiModelCapabilities: ['qwen/qwen3.8-27b'],
    });

    const startedAt = Date.now();
    await mocks.processor!({
      id: 'bull-1',
      data: {
        kind: 'ai',
        aiJobId: 'ai-job-429',
        analysisId: 'analysis-429',
        targetId: 'target-1',
        attemptId: 'attempt-1',
        fencingToken: 'fence-1',
        providerId: 'groq',
        modelId: 'qwen/qwen3.8-27b',
      },
    });
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeGreaterThanOrEqual(1_800);
    expect(mocks.complete).toHaveBeenCalledTimes(2);
    expect(submittedPayloads).toHaveLength(1);
    expect(submittedPayloads[0]).toMatchObject({
      attemptId: 'attempt-1',
      fencingToken: 'fence-1',
      modelId: 'qwen/qwen3.8-27b',
      completion: { status: 'complete', text: '{"results":[]}' },
    });

    await worker.close();
  });

  it('submits a BlockRun 429 immediately so the backend can fail over', async () => {
    const submittedPayloads: Array<Record<string, unknown>> = [];
    const app = express();
    app.use(express.json());
    app.post('/api/internal/work/ai-target/:jobId', (_req, res) => {
      res.status(200).json({
        aiJobId: 'ai-job-blockrun-429',
        analysisId: 'analysis-blockrun-429',
        targetId: 'target-1',
        attemptId: 'attempt-blockrun',
        fencingToken: 'fence-blockrun',
        providerId: 'blockrun',
        modelId: 'nvidia/nemotron-3.5-bolt',
        leaseTtlMs: 30_000,
        request: {
          providerId: 'blockrun',
          modelId: 'nvidia/nemotron-3.5-bolt',
          maxOutputTokens: 1_536,
          timeoutMs: 10_000,
          messages: [{ role: 'user', content: 'Assess button' }],
          responseSchema: { name: 'a11y', strict: true, schema: {} },
        },
      });
    });
    app.post('/api/internal/work/ai-target/:jobId/lease', (_req, res) => {
      res.status(200).json({ renewed: true });
    });
    app.post('/api/internal/results/ai-target/:jobId', (req, res) => {
      submittedPayloads.push(req.body as Record<string, unknown>);
      res.status(200).json({ accepted: true });
    });

    server = createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address() as AddressInfo;
    const backendUrl = `http://127.0.0.1:${addr.port}`;

    mocks.complete.mockRejectedValueOnce(
      new ProviderRequestError('BlockRun rate limit reached', {
        providerId: 'blockrun',
        kind: 'rate_limited',
        retryable: true,
        statusCode: 429,
        providerCode: 'rate_limit_exceeded',
        retryAfterMs: 60_000,
        providerRequestId: 'req-blockrun-429',
      }),
    );

    const worker = await runAiTargetWorker({
      redisUrl: 'redis://test',
      kind: 'ai',
      backendUrl,
      internalToken: 'x'.repeat(32),
      workerInstanceId: 'ai-worker-test',
      aiModelCapabilities: ['nvidia/nemotron-3.5-bolt'],
    });

    const startedAt = Date.now();
    await mocks.processor!({
      id: 'bull-blockrun-429',
      data: {
        kind: 'ai',
        aiJobId: 'ai-job-blockrun-429',
        analysisId: 'analysis-blockrun-429',
        targetId: 'target-1',
        attemptId: 'attempt-blockrun',
        fencingToken: 'fence-blockrun',
        providerId: 'blockrun',
        modelId: 'nvidia/nemotron-3.5-bolt',
      },
    });

    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(submittedPayloads).toHaveLength(1);
    expect(submittedPayloads[0]).toMatchObject({
      attemptId: 'attempt-blockrun',
      fencingToken: 'fence-blockrun',
      providerId: 'blockrun',
      error: {
        metadata: {
          kind: 'rate_limited',
          statusCode: 429,
          retryAfterMs: 60_000,
        },
      },
    });

    await worker.close();
  });
});
