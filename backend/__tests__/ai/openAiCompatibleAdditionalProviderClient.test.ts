import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDERS,
  MODEL_CANDIDATES,
  requireEligibleModel,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type { ProviderRequest } from '../../src/ai/contracts.js';
import { createAdditionalOpenAiCompatibleProviderAdapter } from '../../src/ai/openAiCompatibleAdditionalProviderClient.js';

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
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
  };
  return requireEligibleModel(id).modelId;
}

function makeRequest(
  id: CandidateModelId,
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

function completion(model: string, id = 'provider-request-123') {
  return {
    id,
    model,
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
  };
}

afterEach(() => {
  for (const [id, candidate] of savedCandidates) {
    MODEL_CANDIDATES[id] = candidate;
  }
  savedCandidates.clear();
  vi.restoreAllMocks();
});

describe('OpenAI-compatible OpenRouter and SEA-LION adapters', () => {
  it('pins OpenRouter to the assigned free model provider and strict schema', async () => {
    const modelId: CandidateModelId = 'nvidia/nemotron-3.5-super-vl:free';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(modelId)),
    );
    const adapter = createAdditionalOpenAiCompatibleProviderAdapter('openrouter', {
      fetcher,
      environment: { OPENROUTER_API_KEY: 'test-openrouter-key' },
    });

    const result = await adapter.complete(makeRequest(modelId));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(AI_PROVIDERS.openrouter.endpoint);
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer test-openrouter-key',
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: modelId,
      max_tokens: 2_048,
      stream: false,
      provider: {
        order: ['nvidia'],
        allow_fallbacks: false,
      },
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'accessibility_result',
          strict: true,
          schema,
        },
      },
    });
    expect(result).toMatchObject({
      status: 'complete',
      providerId: 'openrouter',
      modelId,
      text: '{"passed":true}',
      usage: {
        inputTokens: 15,
        outputTokens: 3,
        totalTokens: 18,
      },
    });
  });

  it('uses the SEA-LION OpenAI-compatible endpoint and rejects model mismatches', async () => {
    const modelId: CandidateModelId = 'aisingapore/Qwen-SEA-LION-v4-32B-IT';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion(modelId)),
    );
    const adapter = createAdditionalOpenAiCompatibleProviderAdapter('sea-lion', {
      fetcher,
      environment: { SEA_LION_API_KEY: 'test-sealion-key' },
    });

    const result = await adapter.complete(makeRequest(modelId));
    expect(fetcher.mock.calls[0][0]).toBe(AI_PROVIDERS['sea-lion'].endpoint);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      model: modelId,
      response_format: {
        type: 'json_schema',
        json_schema: { strict: true, schema },
      },
    });
    expect(result).toMatchObject({
      status: 'complete',
      providerId: 'sea-lion',
      modelId,
    });

    const mismatchFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(completion('aisingapore/different-model')),
    );
    const mismatchAdapter = createAdditionalOpenAiCompatibleProviderAdapter('sea-lion', {
      fetcher: mismatchFetcher,
      environment: { SEA_LION_API_KEY: 'test-sealion-key' },
    });
    await expect(mismatchAdapter.complete(makeRequest(modelId))).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: {
        providerId: 'sea-lion',
        kind: 'malformed_response',
      },
    });
  });

  it('pins DreamPrompting routes and validates resolved model and upstream provider', async () => {
    const modelId: CandidateModelId = 'groq/qwen/qwen3.6-27b';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          ...completion('qwen/qwen3.6-27b'),
          provider: 'groq',
        },
        { headers: { 'x-served-by': 'groq' } },
      ),
    );
    const adapter = createAdditionalOpenAiCompatibleProviderAdapter(
      'dream-prompting',
      {
        fetcher,
        environment: {
          DREAMPROMPTING_API_KEY: 'test-dream-prompting-key',
        },
      },
    );

    const result = await adapter.complete(makeRequest(modelId));

    expect(fetcher.mock.calls[0][0]).toBe(
      AI_PROVIDERS['dream-prompting'].endpoint,
    );
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer test-dream-prompting-key',
    );
    expect(new Headers(init?.headers).get('user-agent')).toBe(
      'react-accessibility-checker/1.0',
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: modelId,
      allow_fallback: false,
      max_tokens: 2_048,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'accessibility_result',
          strict: true,
          schema,
        },
      },
    });
    expect(result).toMatchObject({
      status: 'complete',
      providerId: 'dream-prompting',
      modelId,
      text: '{"passed":true}',
    });

    const fallbackFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          ...completion('qwen/qwen3.6-27b'),
          provider: 'google',
        },
        { headers: { 'x-served-by': 'google' } },
      ),
    );
    const fallbackAdapter = createAdditionalOpenAiCompatibleProviderAdapter(
      'dream-prompting',
      {
        fetcher: fallbackFetcher,
        environment: {
          DREAMPROMPTING_API_KEY: 'test-dream-prompting-key',
        },
      },
    );
    await expect(
      fallbackAdapter.complete(makeRequest(modelId)),
    ).rejects.toMatchObject({
      name: 'ProviderRequestError',
      metadata: {
        providerId: 'dream-prompting',
        kind: 'malformed_response',
      },
    });
  });

  it('does not send requests without credentials and maps rate limits', async () => {
    const modelId: CandidateModelId = 'baidu/ernie-5.5-flash-preview:free';
    const noKeyFetcher = vi.fn<typeof fetch>();
    const noKeyAdapter = createAdditionalOpenAiCompatibleProviderAdapter('openrouter', {
      fetcher: noKeyFetcher,
      environment: {},
    });
    await expect(noKeyAdapter.complete(makeRequest(modelId))).rejects.toMatchObject({
      message: 'Provider credentials are not configured.',
      metadata: { providerId: 'openrouter', kind: 'authentication' },
    });
    expect(noKeyFetcher).not.toHaveBeenCalled();

    const limitedFetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { error: { code: 'rate_limit_exceeded' } },
        { status: 429, headers: { 'retry-after': '2' } },
      ),
    );
    const limitedAdapter = createAdditionalOpenAiCompatibleProviderAdapter('openrouter', {
      fetcher: limitedFetcher,
      environment: { OPENROUTER_API_KEY: 'test-openrouter-key' },
    });
    await expect(limitedAdapter.complete(makeRequest(modelId))).rejects.toMatchObject({
      metadata: {
        providerId: 'openrouter',
        kind: 'rate_limited',
        retryable: true,
        retryAfterMs: 2_000,
      },
    });
  });
});
