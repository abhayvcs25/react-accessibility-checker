import { afterEach, describe, expect, it } from 'vitest';
import {
  MODEL_CANDIDATES,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';
import {
  createProviderRegistry,
  parseWorkerModelCapabilities,
} from '../../src/ai/providerRegistry.js';

const saved = new Map<CandidateModelId, ModelCandidate>();

const verifiedProviderModels: readonly (readonly [string, CandidateModelId])[] = [
  ['groq', 'openai/gpt-oss-120b'],
  ['groq', 'openai/gpt-oss-20b'],
  ['groq', 'qwen/qwen3.8-27b'],
  ['cloudflare-workers-ai', '@cf/zai-org/glm-4.7-flash'],
  ['cloudflare-workers-ai', '@cf/google/gemma-4-26b-a4b-it'],
  ['cloudflare-workers-ai', '@cf/ibm-granite/granite-4.0-h-micro'],
  ['openrouter', 'nvidia/nemotron-3.5-lightning:free'],
  ['openrouter', 'nvidia/nemotron-3.5-super-vl:free'],
  ['openrouter', 'baidu/ernie-5.5-flash-preview:free'],
  ['dream-prompting', 'groq/qwen/qwen3.6-27b'],
  ['dream-prompting', 'google/gemini-3.1-flash-lite'],
  ['dream-prompting', 'mistral/mistral-small-latest'],
  ['sea-lion', 'aisingapore/Qwen-SEA-LION-v4-32B-IT'],
  ['sea-lion', 'aisingapore/Gemma-SEA-LION-v4-27B-IT'],
  ['nvidia-nim', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
  ['nvidia-nim', 'nvidia/nemotron-3.5-bolt-e4b'],
  ['nvidia-nim', 'nvidia/nemotron-3.5-super-vl-120b-a12b'],
  ['cohere', 'command-a-plus-05-2026'],
  ['cohere', 'command-a-03-2025'],
  ['cohere', 'command-r-plus-08-2024'],
  ['blockrun', 'nvidia/nemotron-3.5-bolt'],
  ['blockrun', 'nvidia/nemotron-3-ultra-550b'],
  ['blockrun', 'nvidia/nemotron-3-super-120b'],
];

const mockProviderCredentials: NodeJS.ProcessEnv = {
  GROQ_API_KEY: 'test-groq-secret-placeholder',
  CLOUDFLARE_ACCOUNT_ID: 'test-cloudflare-account',
  CLOUDFLARE_API_TOKEN: 'test-cloudflare-token-placeholder',
  OPENROUTER_API_KEY: 'test-openrouter-secret-placeholder',
  DREAMPROMPTING_API_KEY: 'test-dream-prompting-secret-placeholder',
  SEA_LION_API_KEY: 'test-sealion-secret-placeholder',
  NVIDIA_API_KEY: 'test-nvidia-secret-placeholder',
  COHERE_API_KEY: 'test-cohere-secret-placeholder',
  BLOCKRUN_API_KEY: 'test-blockrun-secret-placeholder',
};

function enableModel(modelId: CandidateModelId): void {
  if (!saved.has(modelId)) saved.set(modelId, MODEL_CANDIDATES[modelId]);
  MODEL_CANDIDATES[modelId] = {
    ...MODEL_CANDIDATES[modelId],
    verificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    eligibility: 'eligible',
    operatorEnabled: true,
  };
}

afterEach(() => {
  for (const [modelId, candidate] of saved) {
    MODEL_CANDIDATES[modelId] = candidate;
  }
  saved.clear();
});

describe('provider registry', () => {
  it('fails closed for missing credentials', () => {
    expect(createProviderRegistry({}).getModelStatus('openai/gpt-oss-20b')).toMatchObject({
      status: 'missing_credentials',
      modelId: 'openai/gpt-oss-20b',
      missing: ['GROQ_API_KEY'],
    });
  });

  it('registers BlockRun with the verified candidate models enabled', () => {
    const registry = createProviderRegistry({
      BLOCKRUN_API_KEY: 'test-blockrun-secret-placeholder',
    });
    expect(registry.getAdapter('blockrun')?.providerId).toBe('blockrun');
    expect(
      registry.getModelStatus('nvidia/nemotron-3.5-bolt'),
    ).toMatchObject({
      status: 'ready',
      model: {
        modelId: 'nvidia/nemotron-3.5-bolt',
        providerId: 'blockrun',
      },
    });
  });

  it('registers NVIDIA NIM and Cohere with verified model eligibility', () => {
    const registry = createProviderRegistry({
      NVIDIA_API_KEY: 'test-nvidia-secret-placeholder',
      COHERE_API_KEY: 'test-cohere-secret-placeholder',
    });
    expect(registry.getAdapter('nvidia-nim')?.providerId).toBe('nvidia-nim');
    expect(registry.getAdapter('cohere')?.providerId).toBe('cohere');
    expect(
      registry.getModelStatus('nvidia/nemotron-3.5-lightning-30b-a3b'),
    ).toMatchObject({
      status: 'ready',
      model: { modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
    });
    expect(
      registry.getModelStatus('command-a-plus-05-2026'),
    ).toMatchObject({
      status: 'ready',
      model: { modelId: 'command-a-plus-05-2026' },
    });
  });

  it('registers OpenRouter, SEA-LION, and DreamPrompting with verified eligibility', () => {
    const registry = createProviderRegistry({
      OPENROUTER_API_KEY: 'test-openrouter-secret-placeholder',
      SEA_LION_API_KEY: 'test-sealion-secret-placeholder',
      DREAMPROMPTING_API_KEY: 'test-dream-prompting-secret-placeholder',
    });
    expect(registry.getAdapter('openrouter')?.providerId).toBe('openrouter');
    expect(registry.getAdapter('sea-lion')?.providerId).toBe('sea-lion');
    expect(registry.getAdapter('dream-prompting')?.providerId).toBe(
      'dream-prompting',
    );
    expect(registry.getModelStatus('nvidia/nemotron-3.5-super-vl:free'))
      .toMatchObject({ status: 'ready' });
    expect(registry.getModelStatus('aisingapore/Qwen-SEA-LION-v4-32B-IT'))
      .toMatchObject({ status: 'ready' });
    expect(registry.getModelStatus('groq/qwen/qwen3.6-27b'))
      .toMatchObject({ status: 'ready' });
  });

  it('does not return ready when a verified model lacks credentials', () => {
    enableModel('openai/gpt-oss-20b');
    expect(
      createProviderRegistry({}).getModelStatus('openai/gpt-oss-20b'),
    ).toMatchObject({
      status: 'missing_credentials',
      missing: ['GROQ_API_KEY'],
    });
  });

  it('reports readiness only with verified eligibility and credentials', () => {
    enableModel('openai/gpt-oss-20b');
    expect(
      createProviderRegistry({
        GROQ_API_KEY: 'test-placeholder',
      }).getModelStatus('openai/gpt-oss-20b'),
    ).toMatchObject({
      status: 'ready',
      model: { modelId: 'openai/gpt-oss-20b' },
    });
  });

  it('exposes all 23 verified models only when each provider credential is configured', () => {
    const registry = createProviderRegistry(mockProviderCredentials);
    for (const [providerId, modelId] of verifiedProviderModels) {
      expect(registry.getModelStatus(modelId)).toMatchObject({
        status: 'ready',
        model: { providerId, modelId },
      });
    }

    expect(
      parseWorkerModelCapabilities(undefined, mockProviderCredentials).sort(),
    ).toEqual(verifiedProviderModels.map(([, modelId]) => modelId).sort());
    expect(parseWorkerModelCapabilities(undefined, {})).toEqual([]);
    expect(verifiedProviderModels).toHaveLength(23);
  });

  it('rejects model-worker capability mismatch', () => {
    enableModel('openai/gpt-oss-20b');
    const registry = createProviderRegistry({
      GROQ_API_KEY: 'test-placeholder',
    });
    expect(() =>
      registry.assertWorkerAssignment(
        'openai/gpt-oss-20b',
        ['@cf/google/gemma-4-26b-a4b-it'],
      ),
    ).toThrow('does not include model');
  });

  it('rejects unknown worker capabilities and de-duplicates exact model IDs', () => {
    expect(() => parseWorkerModelCapabilities('not-a-model')).toThrow(
      'unknown model ID',
    );
    expect(
      parseWorkerModelCapabilities(
        'openai/gpt-oss-20b,openai/gpt-oss-20b',
      ),
    ).toEqual(['openai/gpt-oss-20b']);
  });
});
