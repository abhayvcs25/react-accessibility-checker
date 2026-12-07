import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDERS,
  MODEL_CANDIDATES,
  requireEligibleModel,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type { ProviderRequest } from '../../src/ai/contracts.js';
import { createNvidiaNimProviderAdapter } from '../../src/ai/nvidiaNimProviderClient.js';

const apiKey = 'test-nvidia-api-key';
const modelId: CandidateModelId = 'nvidia/nemotron-3.5-lightning-30b-a3b';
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
    verificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'eligible',
    operatorEnabled: true,
    contextTokens: 131_072,
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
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
    id: 'nim-request-123',
    model: resolvedModel,
    choices: [
      {
        finish_reason: 'stop',
        message: { content: '{"passed":true}' },
      },
    ],
    usage: {
      prompt_tokens: 15,
      completion_tokens: 3,
      total_tokens: 18,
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

describe('NVIDIA NIM provider adapter', () => {
  it('sends strict JSON Schema to the assigned model and normalizes its response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion()),
    );
    const adapter = createNvidiaNimProviderAdapter({
      fetcher,
      environment: { NVIDIA_API_KEY: apiKey },
    });

    const result = await adapter.complete(makeRequest());

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(
      AI_PROVIDERS['nvidia-nim'].endpoint,
    );
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
    expect(JSON.parse(String(init?.body))).toEqual({
      model: modelId,
      messages: [
        { role: 'system', content: 'Return the requested JSON result.' },
        { role: 'user', content: 'Check the supplied content.' },
      ],
      max_tokens: 2_048,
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
      providerId: 'nvidia-nim',
      modelId,
      providerRequestId: 'nim-request-123',
      text: '{"passed":true}',
      usage: {
        inputTokens: 15,
        outputTokens: 3,
        totalTokens: 18,
      },
    });
  });

  it('rejects NVIDIA private model metadata that differs from the requested model', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        completion(
          'private/nvidia/nemotron-3.5-super-120b-a12b',
        ),
      ),
    );
    const adapter = createNvidiaNimProviderAdapter({
      fetcher,
      environment: { NVIDIA_API_KEY: apiKey },
    });

    await expect(adapter.complete(makeRequest())).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: {
        providerId: 'nvidia-nim',
        kind: 'malformed_response',
      },
    });
  });

  it('accepts the verified super-vl private alias only with the matching public modelId', async () => {
    const superVlModelId: CandidateModelId =
      'nvidia/nemotron-3.5-super-vl-120b-a12b';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        completion(
          'private/nvidia/nemotron-3.5-super-120b-a12b',
          { modelId: superVlModelId },
        ),
      ),
    );
    const adapter = createNvidiaNimProviderAdapter({
      fetcher,
      environment: { NVIDIA_API_KEY: apiKey },
    });

    await expect(
      adapter.complete(makeRequest(superVlModelId)),
    ).resolves.toMatchObject({
      status: 'complete',
      modelId: superVlModelId,
    });
  });

  it('rejects the super-vl private alias when its JSON modelId is missing or mismatched', async () => {
    const superVlModelId: CandidateModelId =
      'nvidia/nemotron-3.5-super-vl-120b-a12b';
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          completion('private/nvidia/nemotron-3.5-super-120b-a12b'),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          completion('private/nvidia/nemotron-3.5-super-120b-a12b', {
            modelId: 'nvidia/nemotron-3.5-bolt-e4b',
          }),
        ),
      );
    const adapter = createNvidiaNimProviderAdapter({
      fetcher,
      environment: { NVIDIA_API_KEY: apiKey },
    });

    for (let index = 0; index < 2; index += 1) {
      await expect(
        adapter.complete(makeRequest(superVlModelId)),
      ).rejects.toMatchObject({
        name: 'ProviderRequestError',
        metadata: { kind: 'malformed_response' },
      });
    }
  });

  it('does not make a request without credentials and surfaces rate limits', async () => {
    const missingCredentialFetcher = vi.fn<typeof fetch>();
    const missingCredentialAdapter = createNvidiaNimProviderAdapter({
      fetcher: missingCredentialFetcher,
      environment: {},
    });
    await expect(
      missingCredentialAdapter.complete(makeRequest()),
    ).rejects.toMatchObject({
      message: 'NVIDIA NIM credentials are not configured.',
      metadata: { kind: 'authentication' },
    });
    expect(missingCredentialFetcher).not.toHaveBeenCalled();

    const limitedFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { error: { code: 'rate_limit_exceeded' } },
        { status: 429, headers: { 'retry-after': '2' } },
      ),
    );
    const limitedAdapter = createNvidiaNimProviderAdapter({
      fetcher: limitedFetcher,
      environment: { NVIDIA_API_KEY: apiKey },
    });
    await expect(limitedAdapter.complete(makeRequest())).rejects.toMatchObject({
      metadata: {
        kind: 'rate_limited',
        retryable: true,
        retryAfterMs: 2_000,
      },
    });
  });
});
