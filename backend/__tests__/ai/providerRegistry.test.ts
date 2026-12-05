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
  it('fails closed for missing credentials and disabled models', () => {
    expect(createProviderRegistry({}).getModelStatus('openai/gpt-oss-20b')).toMatchObject({
      status: 'disabled',
      modelId: 'openai/gpt-oss-20b',
    });
  });

  it('registers BlockRun while keeping its models blocked pending billing verification', () => {
    const registry = createProviderRegistry({
      BLOCKRUN_API_KEY: 'test-blockrun-secret-placeholder',
    });
    expect(registry.getAdapter('blockrun')?.providerId).toBe('blockrun');
    expect(
      registry.getModelStatus('nvidia/nemotron-3.5-bolt'),
    ).toMatchObject({
      status: 'disabled',
      modelId: 'nvidia/nemotron-3.5-bolt',
    });
  });

  it('registers NVIDIA NIM and Cohere without enabling unverified account configurations', () => {
    const registry = createProviderRegistry({
      NVIDIA_API_KEY: 'test-nvidia-secret-placeholder',
      COHERE_API_KEY: 'test-cohere-secret-placeholder',
    });
    expect(registry.getAdapter('nvidia-nim')?.providerId).toBe('nvidia-nim');
    expect(registry.getAdapter('cohere')?.providerId).toBe('cohere');
    expect(
      registry.getModelStatus('nvidia/nemotron-3.5-lightning-30b-a3b'),
    ).toMatchObject({ status: 'disabled' });
    expect(
      registry.getModelStatus('command-a-plus-05-2026'),
    ).toMatchObject({ status: 'disabled' });
  });

  it('registers OpenRouter, SEA-LION, and DreamPrompting without enabling unverified account configurations', () => {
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
      .toMatchObject({ status: 'disabled' });
    expect(registry.getModelStatus('aisingapore/Qwen-SEA-LION-v4-32B-IT'))
      .toMatchObject({ status: 'disabled' });
    expect(registry.getModelStatus('groq/qwen/qwen3.6-27b'))
      .toMatchObject({ status: 'disabled' });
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
