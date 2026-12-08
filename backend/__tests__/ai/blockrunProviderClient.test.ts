import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDERS,
  MODEL_CANDIDATES,
  requireEligibleModel,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type { ProviderRequest } from '../../src/ai/contracts.js';
import { createBlockRunProviderAdapter } from '../../src/ai/blockrunProviderClient.js';

const apiKey = 'test-blockrun-secret';
const modelId: CandidateModelId = 'nvidia/nemotron-3.5-bolt';
const schema = {
  type: 'object',
  properties: { passed: { type: 'boolean' } },
  required: ['passed'],
  additionalProperties: false,
};
const savedCandidates = new Map<CandidateModelId, ModelCandidate>();

function eligibleModelId(id: CandidateModelId) {
  const candidate = MODEL_CANDIDATES[id];
  if (!savedCandidates.has(id)) savedCandidates.set(id, candidate);
  MODEL_CANDIDATES[id] = {
    ...candidate,
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'eligible',
    operatorEnabled: true,
  };
  return requireEligibleModel(id).modelId;
}

function makeRequest(
  id: CandidateModelId = modelId,
  overrides: Partial<ProviderRequest> = {},
): ProviderRequest {
  return {
    modelId: eligibleModelId(id),
    messages: [
      { role: 'system', content: 'Return the requested JSON result.' },
      { role: 'user', content: 'Check the supplied content.' },
    ],
    maxOutputTokens: 2_048,
    timeoutMs: 1_000,
    responseFormat: 'strict_json_schema',
    responseSchema: {
      name: 'accessibility_result',
      description: 'Structured accessibility assessment.',
      schema,
    },
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    headers: options.headers,
  });
}

function completion(
  resolvedModel = modelId,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'chatcmpl-blockrun-test',
    model: resolvedModel,
    choices: [
      {
        finish_reason: 'stop',
        message: { content: '{"passed":true}' },
      },
    ],
    usage: {
      prompt_tokens: 18,
      completion_tokens: 4,
      total_tokens: 22,
    },
    ...overrides,
  };
}

afterEach(() => {
  for (const [id, candidate] of savedCandidates) {
    MODEL_CANDIDATES[id] = candidate;
  }
  savedCandidates.clear();
  vi.restoreAllMocks();
});

describe('BlockRun provider adapter', () => {
  it('sends strict JSON Schema to the assigned model and validates the resolved model', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(), {
        headers: { 'x-request-id': 'req-blockrun-123' },
      }),
    );
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    const result = await adapter.complete(makeRequest());

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(AI_PROVIDERS.blockrun.endpoint);
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
    expect(JSON.parse(String(init?.body))).toEqual({
      model: modelId,
      messages: [
        { role: 'system', content: 'Return the requested JSON result.' },
        { role: 'user', content: 'Check the supplied content.' },
      ],
      max_tokens: 2_048,
      chat_template_kwargs: { enable_thinking: false },
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'accessibility_result',
          description: 'Structured accessibility assessment.',
          strict: true,
          schema,
        },
      },
    });
    expect(result).toMatchObject({
      status: 'complete',
      providerId: 'blockrun',
      modelId,
      providerRequestId: 'chatcmpl-blockrun-test',
      finishReason: 'stop',
      text: '{"passed":true}',
      usage: {
        inputTokens: 18,
        outputTokens: 4,
        totalTokens: 22,
        source: 'provider',
      },
    });
  });

  it('rejects a response routed to any model other than the assignment', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion('nvidia/nemotron-3-super-120b')),
    );
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: {
        providerId: 'blockrun',
        kind: 'malformed_response',
      },
    });
  });

  it('fails with a sanitized authentication error when credentials are absent', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: {},
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      message: 'BlockRun credentials are not configured.',
      metadata: { kind: 'authentication' },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('includes the HTTP status and sanitized upstream account-credit message', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { error: { code: 'payment_required', message: 'private error text' } },
        { status: 402 },
      ),
    );
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      message: 'BlockRun requires available account credit. (HTTP 402): private error text',
      metadata: {
        kind: 'billing_required',
        statusCode: 402,
        providerCode: 'payment_required',
      },
    });
  });

  it('rejects cancellation before dispatch and malformed response envelopes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ model: modelId, choices: [] }),
    );
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.complete(makeRequest(modelId, { signal: controller.signal })),
    ).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: { kind: 'cancelled' },
    });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: { kind: 'malformed_response' },
    });
  });

  it('classifies a timeout while reading the provider response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const response = jsonResponse(completion());
      vi.spyOn(response, 'json').mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
              once: true,
            });
          }),
      );
      return response;
    });
    const adapter = createBlockRunProviderAdapter({
      fetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    await expect(
      adapter.complete(makeRequest(modelId, { timeoutMs: 10 })),
    ).rejects.toMatchObject({
      name: 'ProviderRequestError',
      message: 'The BlockRun request timed out.',
      metadata: { kind: 'timeout', retryable: true },
    });
  });

  it('preserves rate-limit retry hints and validates returned JSON', async () => {
    const rateLimitFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { error: { code: 'rate_limit_exceeded' } },
        { status: 429, headers: { 'retry-after': '3' } },
      ),
    );
    const adapter = createBlockRunProviderAdapter({
      fetcher: rateLimitFetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });
    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      metadata: {
        kind: 'rate_limited',
        retryable: true,
        retryAfterMs: 3_000,
      },
    });

    const invalidJsonFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(modelId, {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: 'not JSON' },
          },
        ],
      })),
    );
    const invalidJsonAdapter = createBlockRunProviderAdapter({
      fetcher: invalidJsonFetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });
    await expect(invalidJsonAdapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: { kind: 'malformed_response' },
    });
  });

  it('returns recoverable incomplete status when finish_reason is length (empty or truncated JSON)', async () => {
    const emptyFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(modelId, {
        choices: [{
          finish_reason: 'length',
          message: { content: '' },
        }],
      })),
    );
    const emptyAdapter = createBlockRunProviderAdapter({
      fetcher: emptyFetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    await expect(emptyAdapter.complete(makeRequest())).resolves.toMatchObject({
      status: 'incomplete',
      reason: 'length',
      finishReason: 'length',
    });

    const truncatedFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(modelId, {
        choices: [{
          finish_reason: 'length',
          message: { content: '{"results":[{"targetId":"t1"' },
        }],
      })),
    );
    const truncatedAdapter = createBlockRunProviderAdapter({
      fetcher: truncatedFetcher,
      environment: { BLOCKRUN_API_KEY: apiKey },
    });

    await expect(truncatedAdapter.complete(makeRequest())).resolves.toMatchObject({
      status: 'incomplete',
      reason: 'length',
      finishReason: 'length',
      text: '{"results":[{"targetId":"t1"',
    });
  });
});
