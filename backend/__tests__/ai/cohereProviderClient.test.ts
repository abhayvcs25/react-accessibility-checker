import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDERS,
  MODEL_CANDIDATES,
  requireEligibleModel,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type { ProviderRequest } from '../../src/ai/contracts.js';
import {
  COHERE_MIN_REQUEST_TIMEOUT_MS,
  createCohereProviderAdapter,
} from '../../src/ai/cohereProviderClient.js';
import { DEFAULT_ATTEMPT_LEASE_MS } from '../../src/ai/batchLedger.js';

const apiKey = 'test-cohere-api-key';
const modelId: CandidateModelId = 'command-a-plus-05-2026';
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
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'cohere-request-123',
    finish_reason: 'COMPLETE',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '{"passed":true}' }],
    },
    usage: {
      tokens: { input_tokens: 15, output_tokens: 3 },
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
  vi.useRealTimers();
});

describe('Cohere provider adapter', () => {
  it('sends Cohere JSON Schema mode and normalizes the V2 response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion()),
    );
    const adapter = createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    });
    const result = await adapter.complete(makeRequest());

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(AI_PROVIDERS.cohere.endpoint);
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
    expect(JSON.parse(String(init?.body))).toEqual({
      stream: false,
      model: modelId,
      messages: [
        { role: 'system', content: 'Return the requested JSON result.' },
        { role: 'user', content: 'Check the supplied content.' },
      ],
      max_tokens: 2_048,
      thinking: { type: 'disabled' },
      response_format: {
        type: 'json_object',
        schema,
      },
    });
    expect(result).toMatchObject({
      status: 'complete',
      providerId: 'cohere',
      modelId,
      providerRequestId: 'cohere-request-123',
      text: '{"passed":true}',
      usage: {
        inputTokens: 15,
        outputTokens: 3,
        totalTokens: 18,
        source: 'provider',
      },
    });
  });

  it('combines text content blocks and extracts fenced JSON', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion({
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Internal reasoning is ignored.' },
            { type: 'text', text: '```json\n{"passed":' },
            { type: 'text', text: 'true}\n```' },
          ],
        },
      })),
    );
    const result = await createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    }).complete(makeRequest());

    expect(result).toMatchObject({
      status: 'complete',
      text: '{"passed":\ntrue}',
    });
  });

  it('accepts Cohere plain-string message content', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion({
        message: {
          role: 'assistant',
          content: '{"passed":true}',
        },
      })),
    );
    const result = await createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    }).complete(makeRequest());

    expect(result).toMatchObject({
      status: 'complete',
      text: '{"passed":true}',
    });
  });

  it('includes finish reason and route identity when output is empty at max tokens', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion({
        finish_reason: 'MAX_TOKENS',
        message: { role: 'assistant', content: [] },
      })),
    );

    await expect(createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    }).complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      message: expect.stringContaining(
        'finish_reason=MAX_TOKENS; providerId=cohere; modelId=command-a-plus-05-2026',
      ),
    });
  });

  it('keeps large Cohere requests alive for at least 120 seconds', async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | null = null;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          requestSignal = init?.signal ?? null;
          requestSignal?.addEventListener(
            'abort',
            () => reject(new Error('aborted')),
            { once: true },
          );
        }),
    );
    const pending = createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    }).complete(makeRequest(modelId, { timeoutMs: 1_000 }));
    const expectedTimeout = expect(pending).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: { kind: 'timeout', retryable: true },
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(requestSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(119_000);
    await expectedTimeout;
  });

  it('rejects a resolved model mismatch when Cohere returns model metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion({ model: 'command-r-plus-08-2024' })),
    );
    const adapter = createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: {
        providerId: 'cohere',
        kind: 'malformed_response',
      },
    });
  });

  it('requires credentials and preserves trial-key rate-limit retry hints', async () => {
    const missingCredentialFetcher = vi.fn<typeof fetch>();
    const missingCredentialAdapter = createCohereProviderAdapter({
      fetcher: missingCredentialFetcher,
      environment: {},
    });
    await expect(
      missingCredentialAdapter.complete(makeRequest()),
    ).rejects.toMatchObject({
      message: 'Cohere credentials are not configured.',
      metadata: { kind: 'authentication' },
    });
    expect(missingCredentialFetcher).not.toHaveBeenCalled();

    const limitedFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { message: 'rate limit' },
        { status: 429, headers: { 'retry-after': '4' } },
      ),
    );
    const limitedAdapter = createCohereProviderAdapter({
      fetcher: limitedFetcher,
      environment: { COHERE_API_KEY: apiKey },
    });
    await expect(limitedAdapter.complete(makeRequest())).rejects.toMatchObject({
      metadata: {
        kind: 'rate_limited',
        retryable: true,
        retryAfterMs: 4_000,
      },
    });
  });

  it('surfaces upstream error.message on HTTP 400 and keeps timeout < attempt lease', async () => {
    expect(COHERE_MIN_REQUEST_TIMEOUT_MS).toBeLessThan(DEFAULT_ATTEMPT_LEASE_MS);

    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ error: { message: 'bad max_tokens' } }, { status: 400 }),
    );
    const adapter = createCohereProviderAdapter({
      fetcher,
      environment: { COHERE_API_KEY: apiKey },
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      message: expect.stringContaining('bad max_tokens'),
      metadata: { kind: 'invalid_request', statusCode: 400 },
    });
  });
});
