import {
  MODEL_CANDIDATES,
  getProviderCredentials,
  isModelEligible,
  requireEligibleModel,
  type CandidateModelId,
  type EligibleModelCandidate,
} from './config.js';
import type { ProviderAdapter } from './contracts.js';
import { createGroqProviderAdapter } from './groqProviderClient.js';
import { createCloudflareProviderAdapter } from './cloudflareProviderClient.js';
import { createBlockRunProviderAdapter } from './blockrunProviderClient.js';
import { createNvidiaNimProviderAdapter } from './nvidiaNimProviderClient.js';
import { createCohereProviderAdapter } from './cohereProviderClient.js';
import { createAdditionalOpenAiCompatibleProviderAdapter } from './openAiCompatibleAdditionalProviderClient.js';

export type ModelRuntimeStatus =
  | {
      status: 'ready';
      model: EligibleModelCandidate;
    }
  | {
      status: 'disabled' | 'missing_credentials';
      modelId: CandidateModelId;
      reason: string;
      missing?: readonly string[];
    };

export interface ProviderRegistry {
  getAdapter(
    providerId:
      | 'groq'
      | 'cloudflare-workers-ai'
      | 'blockrun'
      | 'nvidia-nim'
      | 'cohere'
      | 'openrouter'
      | 'sea-lion'
      | 'dream-prompting',
  ): ProviderAdapter | null;
  getModelStatus(modelId: CandidateModelId): ModelRuntimeStatus;
  assertWorkerAssignment(
    modelId: CandidateModelId,
    workerCapabilities: readonly CandidateModelId[],
  ): void;
}

export function parseWorkerModelCapabilities(
  value: string | undefined,
  environment: NodeJS.ProcessEnv = process.env,
): readonly CandidateModelId[] {
  const configured = value?.trim();
  if (!configured) {
    return Object.values(MODEL_CANDIDATES)
      .filter((candidate) => isModelEligible(candidate.modelId))
      .map((candidate) => candidate.modelId);
  }
  const modelIds = configured
    .split(',')
    .map((modelId) => modelId.trim())
    .filter(Boolean);
  const valid = modelIds.filter(
    (modelId): modelId is CandidateModelId =>
      Object.hasOwn(MODEL_CANDIDATES, modelId),
  );
  if (valid.length !== modelIds.length) {
    throw new Error('AI_WORKER_MODEL_IDS contains an unknown model ID.');
  }
  return [...new Set(valid)];
}

export function createProviderRegistry(
  environment: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = globalThis.fetch,
): ProviderRegistry {
  const adapters: Partial<
    Record<
      | 'groq'
      | 'cloudflare-workers-ai'
      | 'blockrun'
      | 'nvidia-nim'
      | 'cohere'
      | 'openrouter'
      | 'sea-lion'
      | 'dream-prompting',
      ProviderAdapter
    >
  > = {
    groq: createGroqProviderAdapter({ environment, fetcher }),
    'cloudflare-workers-ai': createCloudflareProviderAdapter({
      environment,
      fetcher,
    }),
    blockrun: createBlockRunProviderAdapter({ environment, fetcher }),
    'nvidia-nim': createNvidiaNimProviderAdapter({ environment, fetcher }),
    cohere: createCohereProviderAdapter({ environment, fetcher }),
    openrouter: createAdditionalOpenAiCompatibleProviderAdapter('openrouter', {
      environment,
      fetcher,
    }),
    'sea-lion': createAdditionalOpenAiCompatibleProviderAdapter('sea-lion', {
      environment,
      fetcher,
    }),
    'dream-prompting': createAdditionalOpenAiCompatibleProviderAdapter(
      'dream-prompting',
      {
        environment,
        fetcher,
      },
    ),
  };

  return {
    getAdapter(providerId) {
      return adapters[providerId] ?? null;
    },
    getModelStatus(modelId) {
      if (!isModelEligible(modelId)) {
        return {
          status: 'disabled',
          modelId,
          reason: MODEL_CANDIDATES[modelId].eligibilityReason,
        };
      }
      const model = requireEligibleModel(modelId);
      const credentials = getProviderCredentials(model.providerId, environment);
      if (credentials.status === 'missing_credentials') {
        return {
          status: 'missing_credentials',
          modelId,
          reason: `Credentials are missing for ${model.providerId}.`,
          missing: credentials.missing,
        };
      }
      return { status: 'ready', model };
    },
    assertWorkerAssignment(modelId, workerCapabilities) {
      if (!workerCapabilities.includes(modelId)) {
        throw new Error(
          `Worker capability set does not include model ${modelId}.`,
        );
      }
      const status = this.getModelStatus(modelId);
      if (status.status !== 'ready') {
        throw new Error(
          `Model ${modelId} is not runnable: ${status.reason}`,
        );
      }
      const model = status.model;
      if (this.getAdapter(model.providerId) === null) {
        throw new Error(
          `No provider adapter is configured for ${model.providerId}.`,
        );
      }
    },
  };
}

