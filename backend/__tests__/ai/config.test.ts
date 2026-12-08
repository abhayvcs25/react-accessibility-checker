import { describe, expect, it } from 'vitest';
import {
  AI_APPLICATION_LIMITS,
  AI_PROVIDERS,
  MODEL_CANDIDATES,
  getConfiguredEligibleModels,
  getEligibleModels,
  getProviderCredentials,
  getProviderCredentialReadiness,
  getServerOptInState,
  isCandidateEligible,
  isCandidateModelId,
  isModelEligible,
  requireEligibleModel,
  type CandidateModelId,
  type ModelCandidate,
} from '../../src/ai/config.js';

const expectedGroqModels: CandidateModelId[] = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];

const expectedCloudflareModels: CandidateModelId[] = [
  '@cf/zai-org/glm-4.7-flash',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/ibm-granite/granite-4.0-h-micro',
];
const expectedBlockRunModels: CandidateModelId[] = [
  'nvidia/nemotron-3.5-bolt',
  'nvidia/nemotron-3-super-120b',
];
const expectedNvidiaNimModels: CandidateModelId[] = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3.5-bolt-e4b',
];
const expectedCohereModels: CandidateModelId[] = [
  'command-a-plus-05-2026',
  'command-a-03-2025',
  'command-r-plus-08-2024',
];
const expectedOpenRouterModels: CandidateModelId[] = [
  'nvidia/nemotron-3.5-lightning:free',
];
const expectedSeaLionModels: CandidateModelId[] = [
  'aisingapore/Qwen-SEA-LION-v4-32B-IT',
  'aisingapore/Gemma-SEA-LION-v4-27B-IT',
];
const expectedDreamPromptingModels: CandidateModelId[] = [];

const retiredModelIds = [
  'groq/qwen/qwen3.6-27b',
  'google/gemini-3.1-flash-lite',
  'mistral/mistral-small-latest',
  'baidu/ernie-5.5-flash-preview:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-ultra-550b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
] as const;

function makeVerifiedCandidate(
  overrides: Partial<ModelCandidate> = {},
): ModelCandidate {
  return {
    ...MODEL_CANDIDATES['openai/gpt-oss-20b'],
    verificationStatus: 'verified',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'eligible',
    operatorEnabled: true,
    ...overrides,
  };
}

describe('shared model catalog', () => {
  it('maps all exact candidate IDs to their documented providers', () => {
    expect(Object.keys(MODEL_CANDIDATES).sort()).toEqual(
      [
        ...expectedGroqModels,
        ...expectedCloudflareModels,
        ...expectedBlockRunModels,
        ...expectedNvidiaNimModels,
        ...expectedCohereModels,
        ...expectedOpenRouterModels,
        ...expectedSeaLionModels,
        ...expectedDreamPromptingModels,
      ].sort(),
    );
    for (const modelId of expectedGroqModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('groq');
    }
    for (const modelId of expectedCloudflareModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe(
        'cloudflare-workers-ai',
      );
    }
    for (const modelId of expectedBlockRunModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('blockrun');
    }
    for (const modelId of expectedNvidiaNimModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('nvidia-nim');
    }
    for (const modelId of expectedCohereModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('cohere');
    }
    for (const modelId of expectedOpenRouterModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('openrouter');
    }
    for (const modelId of expectedSeaLionModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('sea-lion');
    }
    for (const modelId of expectedDreamPromptingModels) {
      expect(MODEL_CANDIDATES[modelId].providerId).toBe('dream-prompting');
    }
  });

  it('does not expose failed live-probe models as candidate IDs', () => {
    for (const modelId of retiredModelIds) {
      expect(isCandidateModelId(modelId)).toBe(false);
      expect(Object.hasOwn(MODEL_CANDIDATES, modelId)).toBe(false);
    }
    expect(getEligibleModels()).toHaveLength(16);
  });

  it('records distinct documentation and account verification dimensions', () => {
    expect(AI_PROVIDERS.groq.accountVerification).toMatchObject({
      status: 'verified',
      source: 'operator_reported_dashboard',
      plan: 'free',
      developerPlanActive: false,
      paymentMethod: false,
      purchasedCredits: false,
      autoRecharge: false,
      projectLimitsConfigured: false,
      developerUpgradesAvailable: false,
      verificationDate: '2026-11-10',
    });
    expect(AI_PROVIDERS['cloudflare-workers-ai']).toMatchObject({
      endpoint:
        'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run',
      endpointKind: 'native-ai-run',
      accountVerification: {
        status: 'verified',
        source: 'operator_reported_dashboard',
        plan: 'workers_free',
        workersPaidActive: false,
        paymentMethodOnFile: false,
        aiGatewayConfigured: false,
        aiGatewayCreditsAdded: false,
        freeNeuronsConsumedAtVerification: 0,
        verificationDate: '2026-11-10',
      },
      publishedLimits: {
        sharedFreeNeuronsPerDay: 10_000,
        freeAllocationResetsAtUtc: '00:00',
        paidOverageUsdPerThousandNeurons: 0.011,
        freeAllocationExhaustionBehavior: 'provider_rejects_requests',
        applicationFreeAllocationGuard:
          'scheduler_estimate_and_ledger_reservation_not_integrated',
      },
    });
    for (const modelId of [
      ...expectedGroqModels,
      ...expectedCloudflareModels,
    ]) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        verificationStatus: 'verified',
        runtimeVerificationStatus: 'verified',
      });
    }
    expect(AI_PROVIDERS.blockrun).toMatchObject({
      endpoint: 'https://api.blockrun.ai/v1/chat/completions',
      endpointKind: 'openai-compatible',
      credentialEnv: ['BLOCKRUN_API_KEY'],
      accountVerification: {
        status: 'verified',
        plan: 'catalog_free_models',
        allowedModelIds: expectedBlockRunModels,
      },
    });
    for (const modelId of expectedBlockRunModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        verificationStatus: 'verified',
        runtimeVerificationStatus: 'verified',
        accountEligibility: 'paid_usage_approved',
        eligibility: 'eligible',
        operatorEnabled: true,
        requiredStructuredOutput: 'strict_json_schema',
        structuredOutput: 'strict_json_schema',
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
    expect(AI_PROVIDERS['nvidia-nim']).toMatchObject({
      endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
      credentialEnv: ['NVIDIA_API_KEY'],
      accountVerification: {
        plan: 'free_trial_rate_limited',
        allowedModelIds: expectedNvidiaNimModels,
      },
    });
    for (const modelId of expectedNvidiaNimModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        contextTokens: 32_000,
        contextLimitEvidence: 'application_cap',
        maxOutputTokens: 2_048,
        outputLimitEvidence: 'application_cap',
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
    expect(AI_PROVIDERS.cohere).toMatchObject({
      endpoint: 'https://api.cohere.com/v2/chat',
      credentialEnv: ['COHERE_API_KEY'],
      publishedLimits: {
        requestsPerMinutePerModel: 20,
        requestsPerMonthForTrialKeys: 1_000,
      },
    });
    for (const modelId of expectedCohereModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        accountEligibility: 'paid_usage_approved',
        eligibility: 'eligible',
        operatorEnabled: true,
        requiredStructuredOutput: 'strict_json_schema',
        structuredOutput: 'strict_json_schema',
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
    expect(AI_PROVIDERS.openrouter).toMatchObject({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      credentialEnv: ['OPENROUTER_API_KEY'],
      accountVerification: {
        plan: 'free_models',
        allowedModelIds: expectedOpenRouterModels,
      },
    });
    for (const modelId of expectedOpenRouterModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        accountEligibility: 'paid_usage_approved',
        eligibility: 'eligible',
        operatorEnabled: true,
        publishedPricing: {
          inputUsdPerMillionTokens: 0,
          outputUsdPerMillionTokens: 0,
        },
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
    expect(AI_PROVIDERS['sea-lion']).toMatchObject({
      endpoint: 'https://api.sea-lion.ai/v1/chat/completions',
      credentialEnv: ['SEA_LION_API_KEY'],
      publishedLimits: { requestsPerMinute: 10 },
      accountVerification: {
        plan: 'free_poc_trial',
        allowedModelIds: expectedSeaLionModels,
      },
    });
    for (const modelId of expectedSeaLionModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        accountEligibility: 'paid_usage_approved',
        eligibility: 'eligible',
        operatorEnabled: true,
        contextTokens: 131_072,
        maxOutputTokens:
          modelId === 'aisingapore/Gemma-SEA-LION-v4-27B-IT' ? 4_096 : 2_048,
        outputLimitEvidence: 'application_cap',
        accountLimits: { requestsPerMinute: 10 },
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
    expect(AI_PROVIDERS['dream-prompting']).toMatchObject({
      endpoint: 'https://dreamprompting.com/api/v1/chat/completions',
      credentialEnv: ['DREAMPROMPTING_API_KEY'],
      publishedLimits: {
        requestsPerMinute: 100,
        requestsPerDay: 5_000,
        tokensPerDay: 500_000,
        maxInputTokens: 32_000,
        maxOutputTokens: 8_192,
      },
      accountVerification: {
        plan: 'free_account',
        allowedModelIds: expectedDreamPromptingModels,
      },
    });
    for (const modelId of expectedDreamPromptingModels) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        accountEligibility: 'paid_usage_approved',
        eligibility: 'eligible',
        operatorEnabled: true,
        contextTokens: 40_192,
        maxInputTokens: 32_000,
        maxOutputTokens: 8_192,
      });
      expect(isModelEligible(modelId)).toBe(true);
    }
  });

  it('preserves verified capabilities and leaves unknown limits explicit', () => {
    expect(MODEL_CANDIDATES['openai/gpt-oss-120b']).toMatchObject({
      contextTokens: 131_072,
      maxOutputTokens: 65_536,
      outputLimitEvidence: 'provider_documented',
      applicationMaxOutputTokens: 2_048,
      structuredOutput: 'strict_json_schema',
    });
    expect(MODEL_CANDIDATES['openai/gpt-oss-20b']).toMatchObject({
      contextTokens: 131_072,
      maxOutputTokens: 65_536,
      applicationMaxOutputTokens: 2_048,
      structuredOutput: 'strict_json_schema',
    });
    expect(MODEL_CANDIDATES['qwen/qwen3.8-27b']).toMatchObject({
      contextTokens: 131_072,
      maxOutputTokens: 16_384,
      outputLimitEvidence: 'provider_documented',
      applicationMaxOutputTokens: 2_048,
      requiredStructuredOutput: 'strict_json_schema',
      structuredOutput: 'strict_json_schema',
    });
    expect(MODEL_CANDIDATES['@cf/zai-org/glm-4.7-flash']).toMatchObject({
      contextTokens: 131_072,
      maxInputTokens: null,
      maxOutputTokens: 4_096,
      outputLimitEvidence: 'operator_reported_documentation',
      applicationMaxOutputTokens: 2_048,
      accountVerificationStatus: 'verified',
      accountEligibility: 'zero_cost_eligible',
      publishedPricing: {
        inputUsdPerMillionTokens: 0.0605,
        outputUsdPerMillionTokens: 0.4,
        inputNeuronsPerMillionTokens: 5_500,
        outputNeuronsPerMillionTokens: 36_400,
      },
      documentedCapabilities: {
        apiParameters: {
          maxTokens: 'documented',
          maxCompletionTokens: 'documented',
          responseFormat: 'documented',
        },
        jsonMode: 'provisional',
        jsonSchemaParameter: 'documented',
        jsonSchemaModelSupport: 'provisional',
        strictJsonSchemaParameter: 'documented',
        strictJsonSchemaModelSupport: 'provisional',
        functionCalling: 'documented',
        reasoning: 'documented',
        zeroDataRetention: 'documented',
      },
      structuredOutput: 'strict_json_schema',
    });
    expect(
      MODEL_CANDIDATES['@cf/google/gemma-4-26b-a4b-it'],
    ).toMatchObject({
      contextTokens: 256_000,
      maxInputTokens: null,
      maxOutputTokens: 8_192,
      outputLimitEvidence: 'operator_reported_documentation',
      applicationMaxOutputTokens: 2_048,
      accountVerificationStatus: 'verified',
      accountEligibility: 'zero_cost_eligible',
      publishedPricing: {
        inputUsdPerMillionTokens: 0.1,
        outputUsdPerMillionTokens: 0.3,
        inputNeuronsPerMillionTokens: 9_091,
        outputNeuronsPerMillionTokens: 27_273,
      },
      documentedCapabilities: {
        vision: 'documented',
        batch: 'documented',
      },
      structuredOutput: 'strict_json_schema',
    });
    expect(
      MODEL_CANDIDATES['@cf/ibm-granite/granite-4.0-h-micro'],
    ).toMatchObject({
      contextTokens: 131_000,
      maxInputTokens: null,
      maxOutputTokens: 8_192,
      outputLimitEvidence: 'operator_reported_documentation',
      applicationMaxOutputTokens: 4_096,
      accountVerificationStatus: 'verified',
      accountEligibility: 'zero_cost_eligible',
      publishedPricing: {
        inputUsdPerMillionTokens: 0.017,
        outputUsdPerMillionTokens: 0.112,
        inputNeuronsPerMillionTokens: 4_545,
        outputNeuronsPerMillionTokens: 13_636,
      },
      documentedCapabilities: {
        apiParameters: {
          maxTokens: 'documented',
          maxCompletionTokens: 'documented',
          responseFormat: 'documented',
        },
        jsonMode: 'unconfirmed',
        jsonSchemaParameter: 'documented',
        jsonSchemaModelSupport: 'documented',
        strictJsonSchemaParameter: 'documented',
        strictJsonSchemaModelSupport: 'documented',
        functionCalling: 'documented',
        zeroDataRetention: 'documented',
      },
      structuredOutput: 'strict_json_schema',
    });
  });

  it('enables all operator-verified provider candidates', () => {
    for (const modelId of Object.keys(MODEL_CANDIDATES) as CandidateModelId[]) {
      expect(MODEL_CANDIDATES[modelId]).toMatchObject({
        eligibility: 'eligible',
        verificationStatus: 'verified',
        verificationDate: '2026-12-07',
        runtimeVerificationStatus: 'verified',
        operatorEnabled: true,
      });
      expect(MODEL_CANDIDATES[modelId].accountVerificationStatus).toBe(
        'verified',
      );
      expect(MODEL_CANDIDATES[modelId].eligibilityReason).toContain(
        'paid usage is explicitly approved',
      );
      expect(isModelEligible(modelId)).toBe(true);
    }
    for (const modelId of expectedGroqModels) {
      expect(MODEL_CANDIDATES[modelId].accountEligibility).toBe(
        'zero_cost_eligible',
      );
      expect(MODEL_CANDIDATES[modelId].accountVerificationStatus).toBe(
        'verified',
      );
      expect(MODEL_CANDIDATES[modelId].accountLimits).toMatchObject({
        requestsPerMinute: 30,
        requestsPerDay: 1_000,
        tokensPerMinute: 8_000,
        tokensPerDay: 200_000,
      });
    }
    expect(MODEL_CANDIDATES['qwen/qwen3.8-27b'].accountLimits.outputTokensPerMinute).toBe(1_000);
    for (const candidate of Object.values(MODEL_CANDIDATES)) {
      if (candidate.maxOutputTokens !== null) {
        expect(candidate.applicationMaxOutputTokens).toBeLessThanOrEqual(
          candidate.maxOutputTokens,
        );
      }
    }
    for (const modelId of expectedCloudflareModels) {
      expect(MODEL_CANDIDATES[modelId].accountEligibility).toBe(
        'zero_cost_eligible',
      );
    }
    for (const modelId of Object.keys(MODEL_CANDIDATES) as CandidateModelId[]) {
      const expectedLimit =
        modelId === 'nvidia/nemotron-3-super-120b'
          ? 16_384
          : modelId === 'nvidia/nemotron-3.5-lightning:free' ||
              modelId === 'aisingapore/Gemma-SEA-LION-v4-27B-IT'
            ? 4_096
          : modelId === '@cf/ibm-granite/granite-4.0-h-micro'
            ? 4_096
            : 2_048;
      expect(MODEL_CANDIDATES[modelId].applicationMaxOutputTokens).toBe(
        expectedLimit,
      );
    }
    expect(getEligibleModels()).toHaveLength(16);
    expect(requireEligibleModel('openai/gpt-oss-120b').modelId).toBe(
      'openai/gpt-oss-120b',
    );
  });

  it('requires explicit operator enablement for partially verified models', () => {
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({
          verificationStatus: 'partially_verified',
          runtimeVerificationStatus: 'partially_verified',
          operatorEnabled: false,
          eligibility: 'disabled_by_operator',
        }),
      ),
    ).toBe(false);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({ verificationStatus: 'unverified' }),
      ),
    ).toBe(false);
    const {
      verificationStatus: _verificationStatus,
      ...missingVerificationStatus
    } = makeVerifiedCandidate();
    expect(isCandidateEligible(missingVerificationStatus)).toBe(false);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({
          verificationStatus: 'partially_verified',
          runtimeVerificationStatus: 'partially_verified',
        }),
      ),
    ).toBe(true);
  });

  it('requires explicit zero-cost account eligibility', () => {
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({ accountEligibility: 'paid_usage_approved' }),
      ),
    ).toBe(true);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ accountEligibility: 'unknown' })),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ accountEligibility: 'unverified' })),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ accountEligibility: 'paid_only' })),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ accountEligibility: null })),
    ).toBe(false);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({
          accountVerificationStatus: 'partially_verified',
        }),
      ),
    ).toBe(false);
    const { accountEligibility: _accountEligibility, ...missingAccountStatus } =
      makeVerifiedCandidate();
    expect(isCandidateEligible(missingAccountStatus)).toBe(false);
  });

  it('requires a documented positive numeric output limit', () => {
    expect(
      isCandidateEligible(makeVerifiedCandidate({ maxOutputTokens: null })),
    ).toBe(false);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({ maxOutputTokens: Number.NaN }),
      ),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ maxOutputTokens: 0 })),
    ).toBe(false);
    const { maxOutputTokens: _maxOutputTokens, ...missingOutputLimit } =
      makeVerifiedCandidate();
    expect(isCandidateEligible(missingOutputLimit)).toBe(false);
  });

  it('requires the structured-output capability configured for the model', () => {
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({ structuredOutput: 'unverified' }),
      ),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ structuredOutput: null })),
    ).toBe(false);
    const {
      structuredOutput: _structuredOutput,
      ...missingStructuredOutput
    } = makeVerifiedCandidate();
    expect(isCandidateEligible(missingStructuredOutput)).toBe(false);
    const {
      requiredStructuredOutput: _requiredStructuredOutput,
      ...missingRequiredOutput
    } = makeVerifiedCandidate();
    expect(isCandidateEligible(missingRequiredOutput)).toBe(false);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({
          documentedCapabilities: {
            ...MODEL_CANDIDATES['openai/gpt-oss-20b'].documentedCapabilities,
            strictJsonSchemaModelSupport: 'provisional',
          },
        }),
      ),
    ).toBe(true);
    expect(
      isCandidateEligible(
        makeVerifiedCandidate({
          documentedCapabilities: {
            ...MODEL_CANDIDATES['openai/gpt-oss-20b'].documentedCapabilities,
            strictJsonSchemaModelSupport: 'unconfirmed',
          },
        }),
      ),
    ).toBe(false);
  });

  it('rejects candidates with missing identity or verification metadata', () => {
    const candidate = makeVerifiedCandidate();
    const { modelId: _modelId, ...missingModelId } = candidate;
    const { providerId: _providerId, ...missingProviderId } = candidate;
    const { contextTokens: _contextTokens, ...missingContext } = candidate;
    const { accountLimits: _accountLimits, ...missingAccountLimits } = candidate;

    expect(isCandidateEligible(missingModelId)).toBe(false);
    expect(isCandidateEligible(missingProviderId)).toBe(false);
    expect(isCandidateEligible(missingContext)).toBe(false);
    expect(isCandidateEligible(missingAccountLimits)).toBe(false);
  });

  it('only accepts an eligible, operator-enabled, fully verified candidate', () => {
    expect(isCandidateEligible(makeVerifiedCandidate())).toBe(true);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ eligibility: 'blocked_unverified' })),
    ).toBe(false);
    expect(
      isCandidateEligible(makeVerifiedCandidate({ operatorEnabled: false })),
    ).toBe(false);
  });

  it('distinguishes published provider caps from unknown account caps', () => {
    expect(AI_PROVIDERS.groq.publishedLimits).toMatchObject({
      requestsPerMinute: 30,
      requestsPerDay: 1_000,
      tokensPerMinute: 8_000,
      tokensPerDay: 200_000,
      scope: 'developer-plan-only-not-free-entitlement',
    });
    expect(AI_PROVIDERS['cloudflare-workers-ai'].publishedLimits).toMatchObject({
      requestsPerMinute: 300,
      sharedFreeNeuronsPerDay: 10_000,
      scope: 'task-level-default-and-conditional-free-allocation',
    });
    expect(MODEL_CANDIDATES['openai/gpt-oss-120b'].accountLimits).toEqual({
      requestsPerMinute: 30,
      requestsPerDay: 1_000,
      tokensPerMinute: 8_000,
      tokensPerDay: 200_000,
    });
    expect(
      Object.values(MODEL_CANDIDATES)
        .filter(({ providerId }) => providerId === 'cloudflare-workers-ai')
        .every(
          ({ accountLimits }) =>
            accountLimits.requestsPerMinute === null &&
            accountLimits.requestsPerDay === null &&
            accountLimits.tokensPerMinute === null &&
            accountLimits.tokensPerDay === null,
        ),
    ).toBe(true);
    expect(
      MODEL_CANDIDATES['@cf/zai-org/glm-4.7-flash'].documentedCapabilities,
    ).toMatchObject({
      apiParameters: {
        maxTokens: 'documented',
        maxCompletionTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonMode: 'provisional',
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    });
    expect(
      MODEL_CANDIDATES['qwen/qwen3.8-27b'].documentedCapabilities,
    ).toMatchObject({
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    });
    expect(AI_APPLICATION_LIMITS).toEqual({
      maxConcurrentPerModel: 1,
      maxConcurrentPerProvider: 1,
      maxConcurrentTotal: 1,
      requestsPerMinutePerProvider: null,
      tokensPerMinutePerProvider: null,
    });
  });
});

describe('server-side provider credentials', () => {
  it('reports credential readiness without returning values', () => {
    const readiness = [
      getProviderCredentialReadiness('groq', {}),
      getProviderCredentialReadiness('cloudflare-workers-ai', {
        CLOUDFLARE_ACCOUNT_ID: 'test-account-id',
      }),
      getProviderCredentialReadiness('groq', {
        GROQ_API_KEY: 'test-groq-secret-placeholder',
      }),
      getProviderCredentialReadiness('cloudflare-workers-ai', {
        CLOUDFLARE_ACCOUNT_ID: 'test-account-id',
        CLOUDFLARE_API_TOKEN: 'test-cloudflare-secret-placeholder',
      }),
      getProviderCredentialReadiness('blockrun', {}),
      getProviderCredentialReadiness('blockrun', {
        BLOCKRUN_API_KEY: 'test-blockrun-secret-placeholder',
      }),
      getProviderCredentialReadiness('nvidia-nim', {}),
      getProviderCredentialReadiness('nvidia-nim', {
        NVIDIA_API_KEY: 'test-nvidia-secret-placeholder',
      }),
      getProviderCredentialReadiness('cohere', {}),
      getProviderCredentialReadiness('cohere', {
        COHERE_API_KEY: 'test-cohere-secret-placeholder',
      }),
      getProviderCredentialReadiness('openrouter', {}),
      getProviderCredentialReadiness('openrouter', {
        OPENROUTER_API_KEY: 'test-openrouter-secret-placeholder',
      }),
      getProviderCredentialReadiness('sea-lion', {}),
      getProviderCredentialReadiness('sea-lion', {
        SEA_LION_API_KEY: 'test-sealion-secret-placeholder',
      }),
      getProviderCredentialReadiness('dream-prompting', {}),
      getProviderCredentialReadiness('dream-prompting', {
        DREAMPROMPTING_API_KEY: 'test-dream-prompting-secret-placeholder',
      }),
    ];

    expect(readiness).toEqual([
      {
        providerId: 'groq',
        configured: false,
        missing: ['GROQ_API_KEY'],
      },
      {
        providerId: 'cloudflare-workers-ai',
        configured: false,
        missing: ['CLOUDFLARE_API_TOKEN'],
      },
      {
        providerId: 'groq',
        configured: true,
        missing: [],
      },
      {
        providerId: 'cloudflare-workers-ai',
        configured: true,
        missing: [],
      },
      {
        providerId: 'blockrun',
        configured: false,
        missing: ['BLOCKRUN_API_KEY'],
      },
      {
        providerId: 'blockrun',
        configured: true,
        missing: [],
      },
      {
        providerId: 'nvidia-nim',
        configured: false,
        missing: ['NVIDIA_API_KEY'],
      },
      {
        providerId: 'nvidia-nim',
        configured: true,
        missing: [],
      },
      {
        providerId: 'cohere',
        configured: false,
        missing: ['COHERE_API_KEY'],
      },
      {
        providerId: 'cohere',
        configured: true,
        missing: [],
      },
      {
        providerId: 'openrouter',
        configured: false,
        missing: ['OPENROUTER_API_KEY'],
      },
      {
        providerId: 'openrouter',
        configured: true,
        missing: [],
      },
      {
        providerId: 'sea-lion',
        configured: false,
        missing: ['SEA_LION_API_KEY'],
      },
      {
        providerId: 'sea-lion',
        configured: true,
        missing: [],
      },
      {
        providerId: 'dream-prompting',
        configured: false,
        missing: ['DREAMPROMPTING_API_KEY'],
      },
      {
        providerId: 'dream-prompting',
        configured: true,
        missing: [],
      },
    ]);
    expect(JSON.stringify(readiness)).not.toContain('test-groq-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain(
      'test-cloudflare-secret-placeholder',
    );
    expect(JSON.stringify(readiness)).not.toContain('test-account-id');
    expect(JSON.stringify(readiness)).not.toContain('test-blockrun-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain('test-nvidia-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain('test-cohere-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain('test-openrouter-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain('test-sealion-secret-placeholder');
    expect(JSON.stringify(readiness)).not.toContain(
      'test-dream-prompting-secret-placeholder',
    );
  });

  it('keeps server opt-ins default-off and accepts only exact booleans', () => {
    expect(getServerOptInState('RAC_CONTEXTUAL_AI_ENABLED', {})).toBe(
      'disabled',
    );
    expect(getServerOptInState('RAC_AI_LIVE_TEST_ENABLED', {})).toBe(
      'disabled',
    );
    expect(
      getServerOptInState('RAC_AI_LIVE_TEST_ENABLED', {
        RAC_AI_LIVE_TEST_ENABLED: 'true',
      }),
    ).toBe('enabled');
    expect(
      getServerOptInState('RAC_AI_LIVE_TEST_ENABLED', {
        RAC_AI_LIVE_TEST_ENABLED: '1',
      }),
    ).toBe('invalid');
  });

  it('keeps catalog eligibility independent from credential presence', () => {
    expect(getEligibleModels()).toHaveLength(16);
    expect(getConfiguredEligibleModels({})).toHaveLength(0);
    expect(
      getProviderCredentialReadiness('groq', {
        GROQ_API_KEY: 'test-groq-secret-placeholder',
      }).configured,
    ).toBe(true);
    expect(getConfiguredEligibleModels({
      GROQ_API_KEY: 'test-groq-secret-placeholder',
    })).toHaveLength(3);
    expect(getEligibleModels()).toHaveLength(16);
  });

  it('reports missing Groq credentials without returning a secret value', () => {
    expect(getProviderCredentials('groq', {})).toEqual({
      status: 'missing_credentials',
      providerId: 'groq',
      missing: ['GROQ_API_KEY'],
    });
  });

  it('requires both Cloudflare account credentials', () => {
    expect(
      getProviderCredentials('cloudflare-workers-ai', {
        CLOUDFLARE_ACCOUNT_ID: 'test-account-id',
      }),
    ).toEqual({
      status: 'missing_credentials',
      providerId: 'cloudflare-workers-ai',
      missing: ['CLOUDFLARE_API_TOKEN'],
    });
  });

  it('requires and trims the BlockRun API key', () => {
    expect(getProviderCredentials('blockrun', {})).toEqual({
      status: 'missing_credentials',
      providerId: 'blockrun',
      missing: ['BLOCKRUN_API_KEY'],
    });
    expect(
      getProviderCredentials('blockrun', {
        BLOCKRUN_API_KEY: ' key-placeholder ',
      }),
    ).toEqual({
      status: 'configured',
      providerId: 'blockrun',
      blockrunApiKey: 'key-placeholder',
    });
  });

  it('requires and trims the NVIDIA NIM and Cohere API keys', () => {
    expect(getProviderCredentials('nvidia-nim', {})).toMatchObject({
      status: 'missing_credentials',
      missing: ['NVIDIA_API_KEY'],
    });
    expect(
      getProviderCredentials('nvidia-nim', {
        NVIDIA_API_KEY: ' nvidia-placeholder ',
      }),
    ).toMatchObject({
      status: 'configured',
      providerId: 'nvidia-nim',
      nvidiaApiKey: 'nvidia-placeholder',
    });
    expect(getProviderCredentials('cohere', {})).toMatchObject({
      status: 'missing_credentials',
      missing: ['COHERE_API_KEY'],
    });
    expect(
      getProviderCredentials('cohere', {
        COHERE_API_KEY: ' cohere-placeholder ',
      }),
    ).toMatchObject({
      status: 'configured',
      providerId: 'cohere',
      cohereApiKey: 'cohere-placeholder',
    });
  });

  it('requires and trims OpenRouter and SEA-LION API keys', () => {
    expect(getProviderCredentials('openrouter', {})).toMatchObject({
      status: 'missing_credentials',
      missing: ['OPENROUTER_API_KEY'],
    });
    expect(
      getProviderCredentials('openrouter', {
        OPENROUTER_API_KEY: ' openrouter-placeholder ',
      }),
    ).toMatchObject({
      status: 'configured',
      providerId: 'openrouter',
      openrouterApiKey: 'openrouter-placeholder',
    });
    expect(getProviderCredentials('sea-lion', {})).toMatchObject({
      status: 'missing_credentials',
      missing: ['SEA_LION_API_KEY'],
    });
    expect(
      getProviderCredentials('sea-lion', {
        SEA_LION_API_KEY: ' sealion-placeholder ',
      }),
    ).toMatchObject({
      status: 'configured',
      providerId: 'sea-lion',
      seaLionApiKey: 'sealion-placeholder',
    });
  });

  it('requires and trims the DreamPrompting API key', () => {
    expect(getProviderCredentials('dream-prompting', {})).toMatchObject({
      status: 'missing_credentials',
      missing: ['DREAMPROMPTING_API_KEY'],
    });
    expect(
      getProviderCredentials('dream-prompting', {
        DREAMPROMPTING_API_KEY: ' dream-prompting-placeholder ',
      }),
    ).toMatchObject({
      status: 'configured',
      providerId: 'dream-prompting',
      dreamPromptingApiKey: 'dream-prompting-placeholder',
    });
  });

  it('reads trimmed credentials only through the backend resolver', () => {
    expect(
      getProviderCredentials('groq', {
        GROQ_API_KEY: ' test-only-placeholder ',
      }),
    ).toEqual({
      status: 'configured',
      providerId: 'groq',
      groqApiKey: 'test-only-placeholder',
    });
    expect(
      getProviderCredentials('cloudflare-workers-ai', {
        CLOUDFLARE_ACCOUNT_ID: ' account-placeholder ',
        CLOUDFLARE_API_TOKEN: ' token-placeholder ',
      }),
    ).toEqual({
      status: 'configured',
      providerId: 'cloudflare-workers-ai',
      cloudflareAccountId: 'account-placeholder',
      cloudflareApiToken: 'token-placeholder',
    });
  });

  it('does not embed credentials in provider metadata', () => {
    expect(JSON.stringify(AI_PROVIDERS)).not.toContain('test-only-placeholder');
    expect(JSON.stringify(AI_PROVIDERS)).toContain('GROQ_API_KEY');
    expect(JSON.stringify(AI_PROVIDERS)).toContain('CLOUDFLARE_API_TOKEN');
  });
});
