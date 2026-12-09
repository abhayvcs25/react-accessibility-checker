import {
  AI_PROVIDERS,
  getProviderCredentials,
  MODEL_CANDIDATES,
  type CandidateModelId,
  type EligibleModelId,
} from './config.js';
import {
  ProviderRequestError,
  type ProviderAdapter,
  type ProviderCompletion,
  type ProviderErrorKind,
  type ProviderRequest,
  type ProviderTokenUsage,
} from './contracts.js';
import { extractJsonObjectText } from './assessmentValidation.js';
import {
  formatEmptyCompletionMessage,
  getSanitizedUpstreamErrorMessage,
} from './providerErrorUtils.js';

type AdditionalOpenAiProviderId = 'openrouter' | 'sea-lion' | 'dream-prompting';

const OPENROUTER_PROVIDER_SLUGS = {
  'nvidia/nemotron-3.5-lightning:free': 'nvidia',
} as const satisfies Record<string, string>;

const DREAM_PROMPTING_ROUTES: Partial<
  Record<CandidateModelId, { provider: string; model: string }>
> = {};

const PROVIDER_MODEL_IDS = {
  openrouter: Object.keys(OPENROUTER_PROVIDER_SLUGS),
  'sea-lion': [
    'aisingapore/Qwen-SEA-LION-v4-32B-IT',
    'aisingapore/Gemma-SEA-LION-v4-27B-IT',
  ],
  'dream-prompting': Object.keys(DREAM_PROMPTING_ROUTES),
} as const satisfies Record<AdditionalOpenAiProviderId, readonly string[]>;

interface CompatibleProviderOptions {
  fetcher?: typeof fetch;
  environment?: NodeJS.ProcessEnv;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSupportedModel(
  providerId: AdditionalOpenAiProviderId,
  modelId: CandidateModelId,
): boolean {
  return (PROVIDER_MODEL_IDS[providerId] as readonly string[]).includes(modelId);
}

function requestError(
  providerId: AdditionalOpenAiProviderId,
  kind: ProviderErrorKind,
  message: string,
  options: {
    retryable?: boolean;
    statusCode?: number | null;
    providerCode?: string | null;
    retryAfterMs?: number | null;
    providerRequestId?: string | null;
  } = {},
): ProviderRequestError {
  return new ProviderRequestError(message, {
    providerId,
    kind,
    retryable: options.retryable ?? false,
    statusCode: options.statusCode ?? null,
    providerCode: options.providerCode ?? null,
    retryAfterMs: options.retryAfterMs ?? null,
    providerRequestId: options.providerRequestId ?? null,
  });
}

function safeIdentifier(value: unknown, secret: string): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes(secret) &&
    /^[a-zA-Z0-9._:/-]+$/.test(value)
    ? value
    : null;
}

function getErrorCode(value: unknown, secret: string): string | null {
  if (!isRecord(value) || !isRecord(value.error)) return null;
  const code = value.error.code ?? value.error.type;
  return typeof code === 'string' &&
    !code.includes(secret) &&
    /^[a-zA-Z0-9_.-]{1,80}$/.test(code)
    ? code
    : null;
}

function getRetryAfterMs(value: string | null): number | null {
  if (value === null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function parseUsage(
  value: unknown,
  providerId: AdditionalOpenAiProviderId,
): ProviderTokenUsage {
  if (value === undefined || value === null) {
    return {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unknown',
    };
  }
  if (!isRecord(value)) {
    throw requestError(providerId, 'malformed_response', 'Provider returned malformed usage data.');
  }
  const parseCount = (count: unknown): number | null => {
    if (count === undefined || count === null) return null;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw requestError(providerId, 'malformed_response', 'Provider returned malformed usage data.');
    }
    return count;
  };
  const inputTokens = parseCount(value.prompt_tokens);
  const outputTokens = parseCount(value.completion_tokens);
  const totalTokens = parseCount(value.total_tokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    source: inputTokens !== null || outputTokens !== null || totalTokens !== null
      ? 'provider'
      : 'unknown',
  };
}

function classifyHttpError(
  providerId: AdditionalOpenAiProviderId,
  statusCode: number,
  providerCode: string | null,
  providerRequestId: string | null,
  retryAfterMs: number | null,
  upstreamMessage: string | null,
): ProviderRequestError {
  const options = { statusCode, providerCode, providerRequestId };
  const withStatus = (summary: string) =>
    `${summary} (HTTP ${statusCode})${upstreamMessage ? `: ${upstreamMessage}` : ''}`;
  if (statusCode === 429) {
    return requestError(providerId, 'rate_limited', withStatus('Provider rate limit was reached.'), {
      ...options,
      retryable: true,
      retryAfterMs,
    });
  }
  if (statusCode === 401 || statusCode === 403) {
    return requestError(providerId, 'authentication', withStatus('Provider rejected the credentials.'), options);
  }
  if (statusCode === 402) {
    return requestError(providerId, 'billing_required', withStatus('Provider requires an eligible account.'), options);
  }
  if ([400, 404, 413, 422].includes(statusCode)) {
    return requestError(providerId, 'invalid_request', withStatus('Provider rejected the request.'), options);
  }
  if (statusCode >= 500) {
    return requestError(providerId, 'unavailable', withStatus('Provider is temporarily unavailable.'), {
      ...options,
      retryable: true,
      retryAfterMs,
    });
  }
  return requestError(providerId, 'unknown', withStatus('Provider returned an unsuccessful response.'), options);
}

function getApiKey(
  providerId: AdditionalOpenAiProviderId,
  environment: NodeJS.ProcessEnv,
): string {
  const credentials = getProviderCredentials(providerId, environment);
  if (credentials.status !== 'configured') {
    throw requestError(providerId, 'authentication', 'Provider credentials are not configured.');
  }
  if (providerId === 'openrouter' && 'openrouterApiKey' in credentials) {
    return credentials.openrouterApiKey;
  }
  if (providerId === 'sea-lion' && 'seaLionApiKey' in credentials) {
    return credentials.seaLionApiKey;
  }
  if (
    providerId === 'dream-prompting' &&
    'dreamPromptingApiKey' in credentials
  ) {
    return credentials.dreamPromptingApiKey;
  }
  throw requestError(providerId, 'authentication', 'Provider credentials are not configured.');
}

export function createAdditionalOpenAiCompatibleProviderAdapter(
  providerId: AdditionalOpenAiProviderId,
  options: CompatibleProviderOptions = {},
): ProviderAdapter {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const environment = options.environment ?? process.env;

  return {
    providerId,
    async complete(request) {
      const modelId: CandidateModelId = request.modelId;
      if (!isSupportedModel(providerId, modelId)) {
        throw requestError(providerId, 'invalid_request', 'This model is not enabled for the provider adapter.');
      }
      const candidate = MODEL_CANDIDATES[modelId];
      if (
        candidate.providerId !== providerId ||
        request.responseFormat !== 'strict_json_schema' ||
        candidate.structuredOutput !== 'strict_json_schema' ||
        !request.responseSchema.name.trim() ||
        !isRecord(request.responseSchema.schema) ||
        !Number.isSafeInteger(request.maxOutputTokens) ||
        request.maxOutputTokens <= 0 ||
        request.maxOutputTokens > candidate.applicationMaxOutputTokens ||
        !Number.isSafeInteger(request.timeoutMs) ||
        request.timeoutMs <= 0 ||
        request.timeoutMs > 2_147_483_647 ||
        request.messages.length === 0 ||
        request.messages.some((message) => message.content.trim().length === 0)
      ) {
        throw requestError(providerId, 'invalid_request', 'The request is incomplete or exceeds configured limits.');
      }

      const apiKey = getApiKey(providerId, environment);
      const requestBody: Record<string, unknown> = {
        model: request.modelId,
        messages: request.messages,
        max_tokens: request.maxOutputTokens,
        stream: false,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: request.responseSchema.name,
            ...(request.responseSchema.description
              ? { description: request.responseSchema.description }
              : {}),
            strict: true,
            schema: request.responseSchema.schema,
          },
        },
      };
      if (providerId === 'openrouter') {
        requestBody.provider = {
          order: [OPENROUTER_PROVIDER_SLUGS[modelId as keyof typeof OPENROUTER_PROVIDER_SLUGS]],
          allow_fallbacks: false,
        };
      }
      if (providerId === 'dream-prompting') {
        requestBody.allow_fallback = false;
      }
      if (
        (providerId === 'openrouter' && modelId.startsWith('nvidia/nemotron-')) ||
        (providerId === 'sea-lion' && modelId.startsWith('aisingapore/'))
      ) {
        requestBody.chat_template_kwargs = { enable_thinking: false };
      }
      if (providerId === 'openrouter') {
        requestBody.reasoning = { exclude: true, effort: 'minimal' };
      }

      let serializedBody: string;
      try {
        serializedBody = JSON.stringify(requestBody);
      } catch {
        throw requestError(providerId, 'invalid_request', 'The request could not be serialized.');
      }

      const controller = new AbortController();
      let timeoutExpired = false;
      const timeout = setTimeout(() => {
        timeoutExpired = true;
        controller.abort();
      }, request.timeoutMs);
      const onAbort = () => controller.abort();
      request.signal?.addEventListener('abort', onAbort, { once: true });
      if (request.signal?.aborted) controller.abort();

      try {
        if (controller.signal.aborted && !timeoutExpired) {
          throw requestError(providerId, 'cancelled', 'The request was cancelled.');
        }
        const endpoint =
          providerId === 'openrouter'
            ? AI_PROVIDERS.openrouter.endpoint
            : providerId === 'sea-lion'
              ? AI_PROVIDERS['sea-lion'].endpoint
              : AI_PROVIDERS['dream-prompting'].endpoint;
        const response = await fetcher(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            accept: 'application/json',
            'content-type': 'application/json',
            ...(providerId === 'dream-prompting'
              ? { 'user-agent': 'react-accessibility-checker/1.0' }
              : {}),
          },
          body: serializedBody,
          signal: controller.signal,
        });
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          if (controller.signal.aborted) {
            throw requestError(
              providerId,
              timeoutExpired ? 'timeout' : 'cancelled',
              timeoutExpired ? 'The request timed out.' : 'The request was cancelled.',
              { retryable: timeoutExpired },
            );
          }
          throw requestError(providerId, 'malformed_response', 'Provider returned a malformed response.', {
            statusCode: response.status,
          });
        }
        const providerRequestId =
          safeIdentifier(isRecord(body) ? body.id : null, apiKey) ??
          safeIdentifier(response.headers.get('x-request-id'), apiKey) ??
          safeIdentifier(response.headers.get('request-id'), apiKey);
        if (!response.ok) {
          throw classifyHttpError(
            providerId,
            response.status,
            getErrorCode(body, apiKey),
            providerRequestId,
            getRetryAfterMs(response.headers.get('retry-after')),
            getSanitizedUpstreamErrorMessage(body, apiKey),
          );
        }
        const dreamRoute = providerId === 'dream-prompting'
          ? DREAM_PROMPTING_ROUTES[modelId as keyof typeof DREAM_PROMPTING_ROUTES]
          : null;
        const resolvedDreamRouteMatches =
          dreamRoute == null ||
          (
            isRecord(body) &&
            (body.model === request.modelId || body.model === dreamRoute.model) &&
            typeof body.provider === 'string' &&
            body.provider.trim().toLowerCase() === dreamRoute.provider &&
            response.headers.get('x-served-by')?.trim().toLowerCase() ===
              dreamRoute.provider
          );
        if (
          !isRecord(body) ||
          (providerId === 'dream-prompting'
            ? !resolvedDreamRouteMatches
            : body.model !== request.modelId) ||
          !Array.isArray(body.choices) ||
          body.choices.length === 0
        ) {
          throw requestError(
            providerId,
            'malformed_response',
            'Provider returned an empty response or a different resolved model.',
            { providerRequestId },
          );
        }
        const choice = body.choices[0];
        if (
          !isRecord(choice) ||
          !isRecord(choice.message) ||
          typeof choice.message.content !== 'string' ||
          typeof choice.finish_reason !== 'string'
        ) {
          throw requestError(providerId, 'malformed_response', 'Provider returned a malformed completion.', {
            providerRequestId,
          });
        }
        const text = choice.message.content;
        if (!text.trim() && choice.finish_reason !== 'length') {
          throw requestError(
            providerId,
            'malformed_response',
            formatEmptyCompletionMessage(
              providerId,
              providerId,
              request.modelId,
              choice.finish_reason,
            ),
            { providerRequestId },
          );
        }
        const common = {
          providerId,
          modelId: request.modelId as EligibleModelId,
          providerRequestId,
          finishReason: choice.finish_reason,
          usage: parseUsage(body.usage, providerId),
        };
        if (choice.finish_reason === 'stop') {
          const jsonText = extractJsonObjectText(text);
          try {
            JSON.parse(jsonText);
          } catch {
            throw requestError(providerId, 'malformed_response', 'Provider returned invalid JSON for a strict-schema request.', {
              providerRequestId,
            });
          }
          return { ...common, status: 'complete', text: jsonText } satisfies ProviderCompletion;
        }
        return {
          ...common,
          status: 'incomplete',
          text,
          reason: choice.finish_reason === 'length'
            ? 'length'
            : choice.finish_reason === 'content_filter'
              ? 'content_filter'
              : 'unsupported',
        };
      } catch (error) {
        if (error instanceof ProviderRequestError) throw error;
        if (controller.signal.aborted) {
          throw requestError(
            providerId,
            timeoutExpired ? 'timeout' : 'cancelled',
            timeoutExpired ? 'The request timed out.' : 'The request was cancelled.',
            { retryable: timeoutExpired },
          );
        }
        throw requestError(providerId, 'transport', 'The request failed before a response was received.', {
          retryable: true,
        });
      } finally {
        clearTimeout(timeout);
        request.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
