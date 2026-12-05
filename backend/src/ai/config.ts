import '../env.js';

export type AiProviderId =
  | 'groq'
  | 'cloudflare-workers-ai'
  | 'blockrun'
  | 'nvidia-nim'
  | 'cohere'
  | 'openrouter'
  | 'sea-lion'
  | 'dream-prompting';

export const AI_PROVIDERS = {
  groq: {
    id: 'groq',
    credentialEnv: ['GROQ_API_KEY'],
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: 30,
      requestsPerDay: 1_000,
      tokensPerMinute: 8_000,
      tokensPerDay: 200_000,
      scope: 'developer-plan-only-not-free-entitlement',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_dashboard',
      plan: 'free',
      developerPlanActive: false,
      allowedModelIds: [
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'qwen/qwen3.8-27b',
      ],
      paymentMethod: false,
      purchasedCredits: false,
      autoRecharge: false,
      projectLimitsConfigured: false,
      developerUpgradesAvailable: false,
      verificationDate: '2026-11-10',
    },
  },
  'cloudflare-workers-ai': {
    id: 'cloudflare-workers-ai',
    credentialEnv: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
    endpoint:
      'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run',
    endpointKind: 'native-ai-run',
    publishedLimits: {
      requestsPerMinute: 300,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
      sharedFreeNeuronsPerDay: 10_000,
      freeAllocationResetsAtUtc: '00:00',
      paidOverageUsdPerThousandNeurons: 0.011,
      freeAllocationExhaustionBehavior: 'provider_rejects_requests',
      applicationFreeAllocationGuard:
        'scheduler_estimate_and_ledger_reservation_not_integrated',
      scope: 'task-level-default-and-conditional-free-allocation',
    },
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
  },
  blockrun: {
    id: 'blockrun',
    credentialEnv: ['BLOCKRUN_API_KEY'],
    endpoint: 'https://api.blockrun.ai/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
      scope: 'account-specific-limits-unverified',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_provider_catalog',
      plan: 'catalog_free_models',
      allowedModelIds: [
        'nvidia/nemotron-3.5-bolt',
        'nvidia/nemotron-3-ultra-550b',
        'nvidia/nemotron-3-super-120b',
      ],
      verificationDate: '2026-12-03',
      billingNote:
        'Model token pricing is listed as free; account-specific request fees and limits are not configured here.',
    },
  },
  'nvidia-nim': {
    id: 'nvidia-nim',
    credentialEnv: ['NVIDIA_API_KEY'],
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
      scope: 'free-trial-account-limits-unverified',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_nvidia_model_catalog',
      plan: 'free_trial_rate_limited',
      allowedModelIds: [
        'nvidia/nemotron-3.5-lightning-30b-a3b',
        'nvidia/nemotron-3.5-bolt-e4b',
        'nvidia/nemotron-3.5-super-vl-120b-a12b',
      ],
      verificationDate: '2026-12-03',
      billingNote:
        'Free-trial access and rate limits are account-specific; account-level cost and quota limits are not configured.',
      routingNote:
        'The super-vl model returned private/nvidia/nemotron-3.5-super-120b-a12b in response metadata and is blocked for exact-routing mismatch.',
    },
  },
  cohere: {
    id: 'cohere',
    credentialEnv: ['COHERE_API_KEY'],
    endpoint: 'https://api.cohere.com/v2/chat',
    endpointKind: 'native-cohere-v2',
    publishedLimits: {
      requestsPerMinutePerModel: 20,
      requestsPerMonthForTrialKeys: 1_000,
      scope: 'trial-key-limits; production-key-type-unverified',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_cohere_documentation',
      plan: 'trial_or_production_key_unverified',
      allowedModelIds: [
        'command-a-plus-05-2026',
        'command-a-03-2025',
        'command-r-plus-08-2024',
      ],
      verificationDate: '2026-12-03',
      billingNote:
        'Cohere trial keys are free and rate-limited; production keys are pay-as-you-go. The configured key type is not verified.',
    },
  },
  openrouter: {
    id: 'openrouter',
    credentialEnv: ['OPENROUTER_API_KEY'],
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
      scope: 'free-model-and-account-specific-limits-unverified',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_openrouter_model_catalog',
      plan: 'free_models',
      allowedModelIds: [
        'nvidia/nemotron-3.5-lightning:free',
        'nvidia/nemotron-3.5-super-vl:free',
        'baidu/ernie-5.5-flash-preview:free',
      ],
      verificationDate: '2026-12-05',
      billingNote:
        'OpenRouter reports zero token prices for these model IDs. Account-level free-tier limits are not configured.',
    },
  },
  'sea-lion': {
    id: 'sea-lion',
    credentialEnv: ['SEA_LION_API_KEY'],
    endpoint: 'https://api.sea-lion.ai/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: 10,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
      scope: 'operator-reported-free-poc-limit',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_ai_singapore_model_catalog',
      plan: 'free_poc_trial',
      allowedModelIds: [
        'aisingapore/Qwen-SEA-LION-v4-32B-IT',
        'aisingapore/Gemma-SEA-LION-v4-27B-IT',
      ],
      verificationDate: '2026-12-05',
      billingNote:
        'The operator reports a free POC key and 10 requests/minute. Account-level daily quotas and production terms are not configured.',
    },
  },
  'dream-prompting': {
    id: 'dream-prompting',
    credentialEnv: ['DREAMPROMPTING_API_KEY'],
    endpoint: 'https://dreamprompting.com/api/v1/chat/completions',
    endpointKind: 'openai-compatible',
    publishedLimits: {
      requestsPerMinute: 100,
      requestsPerDay: 5_000,
      tokensPerDay: 500_000,
      maxInputTokens: 32_000,
      maxOutputTokens: 8_192,
      scope: 'per-ip-burst-and-per-account-rolling-24-hour-quotas',
    },
    accountVerification: {
      status: 'verified',
      source: 'operator_reported_runtime_test_and_dreamprompting_documentation',
      plan: 'free_account',
      allowedModelIds: [
        'groq/qwen/qwen3.6-27b',
        'google/gemini-3.1-flash-lite',
        'mistral/mistral-small-latest',
      ],
      verificationDate: '2026-12-05',
      billingNote:
        'DreamPrompting documents free API keys and shared rolling 24-hour account quotas. Bring-your-own-provider keys may be billed separately and are not included in the free quota.',
      routingNote:
        'Requests disable gateway failover and validate the returned model, provider, and X-Served-By header against the requested route.',
    },
  },
} as const;

export type CandidateModelId =
  | 'openai/gpt-oss-120b'
  | 'openai/gpt-oss-20b'
  | 'qwen/qwen3.8-27b'
  | '@cf/zai-org/glm-4.7-flash'
  | '@cf/google/gemma-4-26b-a4b-it'
  | '@cf/ibm-granite/granite-4.0-h-micro'
  | 'nvidia/nemotron-3.5-bolt'
  | 'nvidia/nemotron-3-ultra-550b'
  | 'nvidia/nemotron-3-super-120b'
  | 'nvidia/nemotron-3.5-lightning-30b-a3b'
  | 'nvidia/nemotron-3.5-bolt-e4b'
  | 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  | 'command-a-plus-05-2026'
  | 'command-a-03-2025'
  | 'command-r-plus-08-2024'
  | 'nvidia/nemotron-3.5-lightning:free'
  | 'nvidia/nemotron-3.5-super-vl:free'
  | 'baidu/ernie-5.5-flash-preview:free'
  | 'aisingapore/Qwen-SEA-LION-v4-32B-IT'
  | 'aisingapore/Gemma-SEA-LION-v4-27B-IT'
  | 'groq/qwen/qwen3.6-27b'
  | 'google/gemini-3.1-flash-lite'
  | 'mistral/mistral-small-latest';

const eligibleModelIdBrand: unique symbol = Symbol('eligible-model-id');
export type EligibleModelId = CandidateModelId & {
  readonly [eligibleModelIdBrand]: true;
};

export type ModelEligibility =
  | 'eligible'
  | 'disabled_by_operator'
  | 'blocked_unverified'
  | 'quota_paused'
  | 'unavailable';

export type VerificationStatus =
  | 'unverified'
  | 'partially_verified'
  | 'verified';

export type AccountEligibility =
  | 'zero_cost_eligible'
  | 'paid_only'
  | 'unverified'
  | 'unknown'
  | null;

export type StructuredOutputCapability =
  | 'strict_json_schema'
  | 'unverified'
  | 'unknown'
  | null;

export type DocumentationStatus =
  | 'documented'
  | 'provisional'
  | 'unconfirmed';

export type OutputLimitEvidence =
  | 'provider_documented'
  | 'operator_reported_documentation'
  | 'unconfirmed';

export interface ModelPublishedPricing {
  inputUsdPerMillionTokens: number | null;
  outputUsdPerMillionTokens: number | null;
  inputNeuronsPerMillionTokens: number | null;
  outputNeuronsPerMillionTokens: number | null;
}

export interface ModelCapabilityEvidence {
  apiParameters: {
    maxTokens: DocumentationStatus;
    maxCompletionTokens: DocumentationStatus;
    responseFormat: DocumentationStatus;
  };
  jsonMode: DocumentationStatus;
  jsonSchemaParameter: DocumentationStatus;
  jsonSchemaModelSupport: DocumentationStatus;
  strictJsonSchemaParameter: DocumentationStatus;
  strictJsonSchemaModelSupport: DocumentationStatus;
  functionCalling: DocumentationStatus;
  reasoning: DocumentationStatus;
  vision: DocumentationStatus;
  batch: DocumentationStatus;
  zeroDataRetention: DocumentationStatus;
}

export interface ModelCandidate {
  providerId: AiProviderId;
  modelId: CandidateModelId;
  verificationStatus: VerificationStatus;
  verificationDate: string;
  accountVerificationStatus: VerificationStatus;
  runtimeVerificationStatus: VerificationStatus;
  accountEligibility: AccountEligibility;
  eligibility: ModelEligibility;
  operatorEnabled: boolean;
  contextTokens: number | null;
  maxInputTokens: number | null;
  maxOutputTokens: number | null;
  outputLimitEvidence: OutputLimitEvidence;
  applicationMaxOutputTokens: number;
  publishedPricing: ModelPublishedPricing;
  documentedCapabilities: ModelCapabilityEvidence;
  requiredStructuredOutput: 'strict_json_schema';
  structuredOutput: StructuredOutputCapability;
  eligibilityReason: string;
  accountLimits: {
    requestsPerMinute: number | null;
    requestsPerDay: number | null;
    tokensPerMinute: number | null;
    tokensPerDay: number | null;
  };
}

const operatorReportedGroqLimits = {
  requestsPerMinute: 30,
  requestsPerDay: 1_000,
  tokensPerMinute: 8_000,
  tokensPerDay: 200_000,
} as const;

const blockedCloudflareLimits = {
  requestsPerMinute: null,
  requestsPerDay: null,
  tokensPerMinute: null,
  tokensPerDay: null,
} as const;

const unconfirmedCapabilities: ModelCapabilityEvidence = {
  apiParameters: {
    maxTokens: 'unconfirmed',
    maxCompletionTokens: 'unconfirmed',
    responseFormat: 'unconfirmed',
  },
  jsonMode: 'unconfirmed',
  jsonSchemaParameter: 'unconfirmed',
  jsonSchemaModelSupport: 'unconfirmed',
  strictJsonSchemaParameter: 'unconfirmed',
  strictJsonSchemaModelSupport: 'unconfirmed',
  functionCalling: 'unconfirmed',
  reasoning: 'unconfirmed',
  vision: 'unconfirmed',
  batch: 'unconfirmed',
  zeroDataRetention: 'unconfirmed',
};

const documentedCloudflareCapabilities: ModelCapabilityEvidence = {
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
  vision: 'unconfirmed',
  batch: 'unconfirmed',
  zeroDataRetention: 'documented',
};

const cloudflareBasePricing = {
  inputNeuronsPerMillionTokens: null,
  outputNeuronsPerMillionTokens: null,
} as const;

const documentedGroqStrictSchemaCapabilities: ModelCapabilityEvidence = {
  ...unconfirmedCapabilities,
  apiParameters: {
    ...unconfirmedCapabilities.apiParameters,
    responseFormat: 'documented',
  },
  jsonSchemaParameter: 'documented',
  jsonSchemaModelSupport: 'documented',
  strictJsonSchemaParameter: 'documented',
  strictJsonSchemaModelSupport: 'documented',
};

const unresolvedGroqQwenCapabilities: ModelCapabilityEvidence = {
  ...documentedGroqStrictSchemaCapabilities,
  strictJsonSchemaModelSupport: 'provisional',
};

export const MODEL_CANDIDATES: Record<CandidateModelId, ModelCandidate> = {
  'openai/gpt-oss-120b': {
    providerId: 'groq',
    modelId: 'openai/gpt-oss-120b',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 65_536,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.15,
      outputUsdPerMillionTokens: 0.6,
      ...cloudflareBasePricing,
    },
    documentedCapabilities: documentedGroqStrictSchemaCapabilities,
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified.',
    accountLimits: operatorReportedGroqLimits,
  },
  'openai/gpt-oss-20b': {
    providerId: 'groq',
    modelId: 'openai/gpt-oss-20b',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 65_536,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.075,
      outputUsdPerMillionTokens: 0.3,
      ...cloudflareBasePricing,
    },
    documentedCapabilities: documentedGroqStrictSchemaCapabilities,
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified.',
    accountLimits: operatorReportedGroqLimits,
  },
  'qwen/qwen3.8-27b': {
    providerId: 'groq',
    modelId: 'qwen/qwen3.8-27b',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.8,
      outputUsdPerMillionTokens: 4,
      ...cloudflareBasePricing,
    },
    documentedCapabilities: unresolvedGroqQwenCapabilities,
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified and Groq documentation conflicts.',
    accountLimits: operatorReportedGroqLimits,
  },
  '@cf/zai-org/glm-4.7-flash': {
    providerId: 'cloudflare-workers-ai',
    modelId: '@cf/zai-org/glm-4.7-flash',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 4_096,
    outputLimitEvidence: 'operator_reported_documentation',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.0605,
      outputUsdPerMillionTokens: 0.4,
      inputNeuronsPerMillionTokens: 5_500,
      outputNeuronsPerMillionTokens: 36_400,
    },
    documentedCapabilities: {
      ...documentedCloudflareCapabilities,
      vision: 'unconfirmed',
      batch: 'unconfirmed',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported Workers Free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified.',
    accountLimits: blockedCloudflareLimits,
  },
  '@cf/google/gemma-4-26b-a4b-it': {
    providerId: 'cloudflare-workers-ai',
    modelId: '@cf/google/gemma-4-26b-a4b-it',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 256_000,
    maxInputTokens: null,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'operator_reported_documentation',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.1,
      outputUsdPerMillionTokens: 0.3,
      inputNeuronsPerMillionTokens: 9_091,
      outputNeuronsPerMillionTokens: 27_273,
    },
    documentedCapabilities: {
      ...documentedCloudflareCapabilities,
      vision: 'documented',
      batch: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported Workers Free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified.',
    accountLimits: blockedCloudflareLimits,
  },
  '@cf/ibm-granite/granite-4.0-h-micro': {
    providerId: 'cloudflare-workers-ai',
    modelId: '@cf/ibm-granite/granite-4.0-h-micro',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-11-10',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'zero_cost_eligible',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_000,
    maxInputTokens: null,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'operator_reported_documentation',
    applicationMaxOutputTokens: 4_096,
    publishedPricing: {
      inputUsdPerMillionTokens: 0.017,
      outputUsdPerMillionTokens: 0.112,
      inputNeuronsPerMillionTokens: 4_545,
      outputNeuronsPerMillionTokens: 13_636,
    },
    documentedCapabilities: {
      ...documentedCloudflareCapabilities,
      jsonMode: 'unconfirmed',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaModelSupport: 'documented',
      vision: 'unconfirmed',
      batch: 'unconfirmed',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator-approved for live assessment evaluation based on reported Workers Free/no-paid-path account status and a successful strict-schema extraction; accessibility assessment accuracy remains unverified.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3.5-bolt': {
    providerId: 'blockrun',
    modelId: 'nvidia/nemotron-3.5-bolt',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and strict JSON Schema output; BlockRun lists this model as free, but account-level request fees and quotas are unverified, so scheduling remains disabled.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3-ultra-550b': {
    providerId: 'blockrun',
    modelId: 'nvidia/nemotron-3-ultra-550b',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 1_000_000,
    maxInputTokens: null,
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and strict JSON Schema output; BlockRun lists this model as free, but account-level request fees and quotas are unverified, so scheduling remains disabled.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3-super-120b': {
    providerId: 'blockrun',
    modelId: 'nvidia/nemotron-3-super-120b',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 16_384,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and strict JSON Schema output; BlockRun lists this model as free, but account-level request fees and quotas are unverified, so scheduling remains disabled.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3.5-lightning-30b-a3b': {
    providerId: 'nvidia-nim',
    modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: null,
    maxInputTokens: null,
    maxOutputTokens: null,
    outputLimitEvidence: 'unconfirmed',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaModelSupport: 'provisional',
      jsonSchemaParameter: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing, connectivity, generation, and strict-schema support. Account billing and quotas plus model context/output limits are unverified, so scheduling remains disabled.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3.5-bolt-e4b': {
    providerId: 'nvidia-nim',
    modelId: 'nvidia/nemotron-3.5-bolt-e4b',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: null,
    maxInputTokens: null,
    maxOutputTokens: null,
    outputLimitEvidence: 'unconfirmed',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaModelSupport: 'provisional',
      jsonSchemaParameter: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing, connectivity, generation, and strict-schema support. Account billing and quotas plus model context/output limits are unverified, so scheduling remains disabled.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3.5-super-vl-120b-a12b': {
    providerId: 'nvidia-nim',
    modelId: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    verificationStatus: 'partially_verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'partially_verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: null,
    maxInputTokens: null,
    maxOutputTokens: null,
    outputLimitEvidence: 'unconfirmed',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaModelSupport: 'provisional',
      jsonSchemaParameter: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Blocked: NVIDIA returned private/nvidia/nemotron-3.5-super-120b-a12b in provider response metadata instead of the assigned model ID. Billing, quotas, and context/output limits are also unverified.',
    accountLimits: blockedCloudflareLimits,
  },
  'command-a-plus-05-2026': {
    providerId: 'cohere',
    modelId: 'command-a-plus-05-2026',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 65_536,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and JSON Schema output. The configured Cohere key type is unknown; trial keys are free while production keys are billed, so scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: 20,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'command-a-03-2025': {
    providerId: 'cohere',
    modelId: 'command-a-03-2025',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 262_144,
    maxInputTokens: null,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and JSON Schema output. The configured Cohere key type is unknown; trial keys are free while production keys are billed, so scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: 20,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'command-r-plus-08-2024': {
    providerId: 'cohere',
    modelId: 'command-r-plus-08-2024',
    verificationStatus: 'verified',
    verificationDate: '2026-12-03',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: 4_096,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator verified exact routing, connectivity, response generation, and JSON Schema output. The configured Cohere key type is unknown; trial keys are free while production keys are billed, so scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: 20,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'nvidia/nemotron-3.5-lightning:free': {
    providerId: 'openrouter',
    modelId: 'nvidia/nemotron-3.5-lightning:free',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 1_000_000,
    maxInputTokens: null,
    maxOutputTokens: 65_536,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. OpenRouter currently does not list response_format among this endpoint’s supported parameters, and account-level free-tier limits are unverified; scheduling remains disabled pending reconciliation.',
    accountLimits: blockedCloudflareLimits,
  },
  'nvidia/nemotron-3.5-super-vl:free': {
    providerId: 'openrouter',
    modelId: 'nvidia/nemotron-3.5-super-vl:free',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 1_000_000,
    maxInputTokens: 868_928,
    maxOutputTokens: 131_072,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. The OpenRouter endpoint reports zero token price, but account-level free-tier limits are unknown; scheduling remains disabled pending account confirmation.',
    accountLimits: blockedCloudflareLimits,
  },
  'baidu/ernie-5.5-flash-preview:free': {
    providerId: 'openrouter',
    modelId: 'baidu/ernie-5.5-flash-preview:free',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 1_024_000,
    maxInputTokens: null,
    maxOutputTokens: 921_600,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'documented',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'documented',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. OpenRouter reports zero token price, but account-level free-tier limits are unknown; scheduling remains disabled pending account confirmation.',
    accountLimits: blockedCloudflareLimits,
  },
  'aisingapore/Qwen-SEA-LION-v4-32B-IT': {
    providerId: 'sea-lion',
    modelId: 'aisingapore/Qwen-SEA-LION-v4-32B-IT',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: null,
    outputLimitEvidence: 'unconfirmed',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification and a free POC key limited to 10 requests/minute. The API key’s account quota and model output-token limit are not documented here, so scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: 10,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'aisingapore/Gemma-SEA-LION-v4-27B-IT': {
    providerId: 'sea-lion',
    modelId: 'aisingapore/Gemma-SEA-LION-v4-27B-IT',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 131_072,
    maxInputTokens: null,
    maxOutputTokens: null,
    outputLimitEvidence: 'unconfirmed',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'documented',
      },
      jsonSchemaParameter: 'documented',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'documented',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification and a free POC key limited to 10 requests/minute. The API key’s account quota and model output-token limit are not documented here, so scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: 10,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'groq/qwen/qwen3.6-27b': {
    providerId: 'dream-prompting',
    modelId: 'groq/qwen/qwen3.6-27b',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 40_192,
    maxInputTokens: 32_000,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaParameter: 'provisional',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. DreamPrompting documents the free quota and request caps, but the configured key has not been verified as a free-tier rather than BYOK key, and strict JSON Schema support is not documented; scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'google/gemini-3.1-flash-lite': {
    providerId: 'dream-prompting',
    modelId: 'google/gemini-3.1-flash-lite',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 40_192,
    maxInputTokens: 32_000,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaParameter: 'provisional',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. DreamPrompting documents the free quota and request caps, but the configured key has not been verified as a free-tier rather than BYOK key, and strict JSON Schema support is not documented; scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
  'mistral/mistral-small-latest': {
    providerId: 'dream-prompting',
    modelId: 'mistral/mistral-small-latest',
    verificationStatus: 'verified',
    verificationDate: '2026-12-05',
    accountVerificationStatus: 'verified',
    runtimeVerificationStatus: 'verified',
    accountEligibility: 'unknown',
    eligibility: 'blocked_unverified',
    operatorEnabled: false,
    contextTokens: 40_192,
    maxInputTokens: 32_000,
    maxOutputTokens: 8_192,
    outputLimitEvidence: 'provider_documented',
    applicationMaxOutputTokens: 2_048,
    publishedPricing: {
      inputUsdPerMillionTokens: null,
      outputUsdPerMillionTokens: null,
      inputNeuronsPerMillionTokens: null,
      outputNeuronsPerMillionTokens: null,
    },
    documentedCapabilities: {
      ...unconfirmedCapabilities,
      apiParameters: {
        ...unconfirmedCapabilities.apiParameters,
        maxTokens: 'documented',
        responseFormat: 'provisional',
      },
      jsonSchemaParameter: 'provisional',
      jsonSchemaModelSupport: 'provisional',
      strictJsonSchemaParameter: 'provisional',
      strictJsonSchemaModelSupport: 'provisional',
    },
    requiredStructuredOutput: 'strict_json_schema',
    structuredOutput: 'strict_json_schema',
    eligibilityReason:
      'Operator reports exact routing and strict-schema runtime verification. DreamPrompting documents the free quota and request caps, but the configured key has not been verified as a free-tier rather than BYOK key, and strict JSON Schema support is not documented; scheduling remains disabled.',
    accountLimits: {
      requestsPerMinute: null,
      requestsPerDay: null,
      tokensPerMinute: null,
      tokensPerDay: null,
    },
  },
};

export type EligibleModelCandidate = Omit<
  ModelCandidate,
  | 'modelId'
  | 'eligibility'
  | 'operatorEnabled'
  | 'verificationStatus'
  | 'accountVerificationStatus'
  | 'runtimeVerificationStatus'
  | 'accountEligibility'
  | 'outputLimitEvidence'
  | 'applicationMaxOutputTokens'
  | 'maxOutputTokens'
  | 'structuredOutput'
  | 'contextTokens'
> & {
  modelId: EligibleModelId;
  eligibility: 'eligible';
  operatorEnabled: true;
  verificationStatus: 'partially_verified' | 'verified';
  accountVerificationStatus: 'verified';
  runtimeVerificationStatus: 'partially_verified' | 'verified';
  accountEligibility: 'zero_cost_eligible';
  applicationMaxOutputTokens: number;
  outputLimitEvidence: Exclude<OutputLimitEvidence, 'unconfirmed'>;
  maxOutputTokens: number;
  requiredStructuredOutput: 'strict_json_schema';
  structuredOutput: 'strict_json_schema';
  contextTokens: number;
};

export class ModelNotEligibleError extends Error {
  constructor(
    readonly modelId: CandidateModelId,
    readonly reason: string,
  ) {
    super(`Model ${modelId} is not eligible: ${reason}`);
    this.name = 'ModelNotEligibleError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isKnownAccountLimit(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0)
  );
}

export function isCandidateModelId(value: string): value is CandidateModelId {
  return Object.hasOwn(MODEL_CANDIDATES, value);
}

export function isCandidateEligible(
  candidate: unknown,
): candidate is EligibleModelCandidate {
  if (!isRecord(candidate)) {
    return false;
  }

  const modelId = candidate.modelId;
  if (
    typeof modelId !== 'string' ||
    !isCandidateModelId(modelId)
  ) {
    return false;
  }

  const config = MODEL_CANDIDATES[modelId];
  if (!config) return false;

  if (
    candidate.verificationStatus !== 'verified' &&
    candidate.verificationStatus !== 'partially_verified'
  ) {
    return false;
  }
  if (candidate.accountVerificationStatus !== 'verified') {
    return false;
  }
  if (
    candidate.runtimeVerificationStatus !== 'verified' &&
    candidate.runtimeVerificationStatus !== 'partially_verified'
  ) {
    return false;
  }
  if (candidate.accountEligibility !== 'zero_cost_eligible') {
    return false;
  }
  if (candidate.eligibility !== 'eligible') {
    return false;
  }
  if (candidate.operatorEnabled !== true) {
    return false;
  }
  if (
    typeof candidate.maxOutputTokens !== 'number' ||
    !Number.isFinite(candidate.maxOutputTokens) ||
    candidate.maxOutputTokens <= 0
  ) {
    return false;
  }
  if (
    candidate.outputLimitEvidence !== 'provider_documented' &&
    candidate.outputLimitEvidence !== 'operator_reported_documentation'
  ) {
    return false;
  }
  if (
    typeof candidate.applicationMaxOutputTokens !== 'number' ||
    !Number.isFinite(candidate.applicationMaxOutputTokens) ||
    candidate.applicationMaxOutputTokens <= 0
  ) {
    return false;
  }
  if (
    candidate.applicationMaxOutputTokens > candidate.maxOutputTokens
  ) {
    return false;
  }
  if (candidate.requiredStructuredOutput !== 'strict_json_schema') {
    return false;
  }
  if (candidate.structuredOutput !== candidate.requiredStructuredOutput) {
    return false;
  }
  if (
    typeof candidate.contextTokens !== 'number' ||
    !Number.isFinite(candidate.contextTokens) ||
    candidate.contextTokens <= 0
  ) {
    return false;
  }
  if (!isRecord(candidate.documentedCapabilities)) {
    return false;
  }
  if (candidate.documentedCapabilities.strictJsonSchemaModelSupport === 'unconfirmed') {
    return false;
  }
  if (!isRecord(candidate.accountLimits)) {
    return false;
  }
  for (const key of [
    'requestsPerMinute',
    'requestsPerDay',
    'tokensPerMinute',
    'tokensPerDay',
  ] as const) {
    const limit = candidate.accountLimits[key];
    if (
      limit !== null &&
      (typeof limit !== 'number' ||
        !Number.isSafeInteger(limit) ||
        limit < 0)
    ) {
      return false;
    }
  }

  return (
    candidate.providerId === 'groq' ||
    candidate.providerId === 'cloudflare-workers-ai' ||
    candidate.providerId === 'blockrun' ||
    candidate.providerId === 'nvidia-nim' ||
    candidate.providerId === 'cohere' ||
    candidate.providerId === 'openrouter' ||
    candidate.providerId === 'sea-lion' ||
    candidate.providerId === 'dream-prompting'
  );
}

function asEligibleCandidate(
  candidate: ModelCandidate,
): EligibleModelCandidate | undefined {
  if (!isCandidateEligible(candidate)) {
    return undefined;
  }
  return {
    providerId: candidate.providerId,
    modelId: candidate.modelId as EligibleModelId,
    verificationStatus: candidate.verificationStatus,
    verificationDate: candidate.verificationDate,
    accountVerificationStatus: candidate.accountVerificationStatus,
    runtimeVerificationStatus: candidate.runtimeVerificationStatus,
    accountEligibility: candidate.accountEligibility,
    eligibility: 'eligible',
    operatorEnabled: true,
    contextTokens: candidate.contextTokens,
    maxInputTokens: candidate.maxInputTokens,
    applicationMaxOutputTokens: candidate.applicationMaxOutputTokens,
    maxOutputTokens: candidate.maxOutputTokens,
    outputLimitEvidence: candidate.outputLimitEvidence,
    publishedPricing: candidate.publishedPricing,
    documentedCapabilities: candidate.documentedCapabilities,
    requiredStructuredOutput: candidate.requiredStructuredOutput,
    structuredOutput: 'strict_json_schema',
    eligibilityReason: candidate.eligibilityReason,
    accountLimits: candidate.accountLimits,
  };
}

export function getEligibleModels(): EligibleModelCandidate[] {
  return Object.values(MODEL_CANDIDATES).flatMap((candidate) => {
    const eligible = asEligibleCandidate(candidate);
    return eligible ? [eligible] : [];
  });
}

export function requireEligibleModel(
  modelId: CandidateModelId,
): EligibleModelCandidate {
  const candidate = MODEL_CANDIDATES[modelId];
  const eligible = asEligibleCandidate(candidate);
  if (!eligible) {
    throw new ModelNotEligibleError(modelId, candidate.eligibilityReason);
  }
  return eligible;
}

export function isModelEligible(modelId: CandidateModelId): boolean {
  return isCandidateEligible(MODEL_CANDIDATES[modelId]);
}

export type ProviderCredentials =
  | {
      status: 'configured';
      providerId: AiProviderId;
      groqApiKey: string;
    }
  | {
      status: 'configured';
      providerId: AiProviderId;
      cloudflareAccountId: string;
      cloudflareApiToken: string;
    }
  | {
      status: 'configured';
      providerId: 'blockrun';
      blockrunApiKey: string;
    }
  | {
      status: 'configured';
      providerId: 'nvidia-nim';
      nvidiaApiKey: string;
    }
  | {
      status: 'configured';
      providerId: 'cohere';
      cohereApiKey: string;
    }
  | {
      status: 'configured';
      providerId: 'openrouter';
      openrouterApiKey: string;
    }
  | {
      status: 'configured';
      providerId: 'sea-lion';
      seaLionApiKey: string;
    }
  | {
      status: 'configured';
      providerId: 'dream-prompting';
      dreamPromptingApiKey: string;
    }
  | {
      status: 'missing_credentials';
      providerId: AiProviderId;
      missing: readonly string[];
    };

export function getProviderCredentials(
  providerId: AiProviderId,
  environment: NodeJS.ProcessEnv = process.env,
): ProviderCredentials {
  if (providerId === 'groq') {
    const groqApiKey = environment.GROQ_API_KEY?.trim();
    return groqApiKey
      ? { status: 'configured', providerId, groqApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['GROQ_API_KEY'],
        };
  }

  if (providerId === 'cloudflare-workers-ai') {
    const cloudflareAccountId = environment.CLOUDFLARE_ACCOUNT_ID?.trim();
    const cloudflareApiToken = environment.CLOUDFLARE_API_TOKEN?.trim();
    if (!cloudflareAccountId || !cloudflareApiToken) {
      return {
        status: 'missing_credentials',
        providerId,
        missing: [
          ...(cloudflareAccountId ? [] : ['CLOUDFLARE_ACCOUNT_ID']),
          ...(cloudflareApiToken ? [] : ['CLOUDFLARE_API_TOKEN']),
        ],
      };
    }
    return {
      status: 'configured',
      providerId,
      cloudflareAccountId,
      cloudflareApiToken,
    };
  }
  if (providerId === 'blockrun') {
    const blockrunApiKey = environment.BLOCKRUN_API_KEY?.trim();
    return blockrunApiKey
      ? { status: 'configured', providerId, blockrunApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['BLOCKRUN_API_KEY'],
        };
  }
  if (providerId === 'nvidia-nim') {
    const nvidiaApiKey = environment.NVIDIA_API_KEY?.trim();
    return nvidiaApiKey
      ? { status: 'configured', providerId, nvidiaApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['NVIDIA_API_KEY'],
        };
  }
  if (providerId === 'cohere') {
    const cohereApiKey = environment.COHERE_API_KEY?.trim();
    return cohereApiKey
      ? { status: 'configured', providerId, cohereApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['COHERE_API_KEY'],
        };
  }
  if (providerId === 'openrouter') {
    const openrouterApiKey = environment.OPENROUTER_API_KEY?.trim();
    return openrouterApiKey
      ? { status: 'configured', providerId, openrouterApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['OPENROUTER_API_KEY'],
        };
  }
  if (providerId === 'sea-lion') {
    const seaLionApiKey = environment.SEA_LION_API_KEY?.trim();
    return seaLionApiKey
      ? { status: 'configured', providerId, seaLionApiKey }
      : {
          status: 'missing_credentials',
          providerId,
          missing: ['SEA_LION_API_KEY'],
        };
  }
  const dreamPromptingApiKey = environment.DREAMPROMPTING_API_KEY?.trim();
  return dreamPromptingApiKey
    ? { status: 'configured', providerId, dreamPromptingApiKey }
    : {
        status: 'missing_credentials',
        providerId,
        missing: ['DREAMPROMPTING_API_KEY'],
      };
}

export interface ProviderCredentialReadiness {
  providerId: AiProviderId;
  configured: boolean;
  missing: readonly string[];
}

export function getProviderCredentialReadiness(
  providerId: AiProviderId,
  environment: NodeJS.ProcessEnv = process.env,
): ProviderCredentialReadiness {
  if (providerId === 'groq') {
    const configured = Boolean(environment.GROQ_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['GROQ_API_KEY'],
    };
  }

  if (providerId === 'cloudflare-workers-ai') {
    const missing = [
      ...(environment.CLOUDFLARE_ACCOUNT_ID?.trim() ? [] : ['CLOUDFLARE_ACCOUNT_ID']),
      ...(environment.CLOUDFLARE_API_TOKEN?.trim() ? [] : ['CLOUDFLARE_API_TOKEN']),
    ];
    return {
      providerId,
      configured: missing.length === 0,
      missing,
    };
  }
  if (providerId === 'blockrun') {
    const configured = Boolean(environment.BLOCKRUN_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['BLOCKRUN_API_KEY'],
    };
  }
  if (providerId === 'nvidia-nim') {
    const configured = Boolean(environment.NVIDIA_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['NVIDIA_API_KEY'],
    };
  }
  if (providerId === 'cohere') {
    const configured = Boolean(environment.COHERE_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['COHERE_API_KEY'],
    };
  }
  if (providerId === 'openrouter') {
    const configured = Boolean(environment.OPENROUTER_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['OPENROUTER_API_KEY'],
    };
  }
  if (providerId === 'sea-lion') {
    const configured = Boolean(environment.SEA_LION_API_KEY?.trim());
    return {
      providerId,
      configured,
      missing: configured ? [] : ['SEA_LION_API_KEY'],
    };
  }
  const configured = Boolean(environment.DREAMPROMPTING_API_KEY?.trim());
  return {
    providerId,
    configured,
    missing: configured ? [] : ['DREAMPROMPTING_API_KEY'],
  };
}

export type ServerOptInState = 'disabled' | 'enabled' | 'invalid';

export function getServerOptInState(
  name: 'RAC_CONTEXTUAL_AI_ENABLED' | 'RAC_AI_LIVE_TEST_ENABLED',
  environment: NodeJS.ProcessEnv = process.env,
): ServerOptInState {
  const value = environment[name]?.trim();
  if (value === undefined || value === '' || value === 'false') {
    return 'disabled';
  }
  return value === 'true' ? 'enabled' : 'invalid';
}

export const AI_APPLICATION_LIMITS = {
  maxConcurrentPerModel: 1,
  maxConcurrentPerProvider: 1,
  maxConcurrentTotal: 1,
  requestsPerMinutePerProvider: null,
  tokensPerMinutePerProvider: null,
} as const;