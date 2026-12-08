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

const BLOCKRUN_SUPPORTED_MODEL_IDS = [
  'nvidia/nemotron-3.5-bolt',
  'nvidia/nemotron-3-super-120b',
] as const satisfies readonly CandidateModelId[];

interface BlockRunClientOptions {
  fetcher?: typeof fetch;
  environment?: NodeJS.ProcessEnv;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBlockRunSupportedModel(
  modelId: CandidateModelId,
): modelId is (typeof BLOCKRUN_SUPPORTED_MODEL_IDS)[number] {
  return BLOCKRUN_SUPPORTED_MODEL_IDS.some((id) => id === modelId);
}

function requestError(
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
    providerId: 'blockrun',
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
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }
  const code = value.error.code ?? value.error.type;
  return typeof code === 'string' &&
    !code.includes(secret) &&
    /^[a-zA-Z0-9_.-]{1,80}$/.test(code)
    ? code
    : null;
}

function getRetryAfterMs(value: string | null, now = Date.now()): number | null {
  if (value === null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function parseUsage(value: unknown): ProviderTokenUsage {
  if (value === undefined || value === null) {
    return {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unknown',
    };
  }
  if (!isRecord(value)) {
    throw requestError('malformed_response', 'BlockRun returned malformed usage data.');
  }
  const parseCount = (count: unknown): number | null => {
    if (count === undefined || count === null) return null;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw requestError('malformed_response', 'BlockRun returned malformed usage data.');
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
    return requestError('rate_limited', withStatus('BlockRun rate limit was reached.'), {
      ...options,
      retryable: true,
      retryAfterMs,
    });
  }
  if (statusCode === 401 || statusCode === 403) {
    return requestError('authentication', withStatus('BlockRun rejected the credentials.'), options);
  }
  if ([400, 404, 413, 422].includes(statusCode)) {
    return requestError('invalid_request', withStatus('BlockRun rejected the request.'), options);
  }
  if (statusCode === 402) {
    return requestError('billing_required', withStatus('BlockRun requires available account credit.'), options);
  }
  if (statusCode >= 500) {
    return requestError('unavailable', withStatus('BlockRun is temporarily unavailable.'), {
      ...options,
      retryable: true,
      retryAfterMs,
    });
  }
  return requestError('unknown', withStatus('BlockRun returned an unsuccessful response.'), options);
}

export function createBlockRunProviderAdapter(
  options: BlockRunClientOptions = {},
): ProviderAdapter {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const environment = options.environment ?? process.env;

  return {
    providerId: 'blockrun',
    async complete(request) {
      const modelId: CandidateModelId = request.modelId;
      if (!isBlockRunSupportedModel(modelId)) {
        throw requestError('invalid_request', 'This BlockRun model is not enabled in the provider adapter.');
      }
      const candidate = MODEL_CANDIDATES[modelId];
      if (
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
        throw requestError('invalid_request', 'The BlockRun request is incomplete or exceeds configured limits.');
      }

      const credentials = getProviderCredentials('blockrun', environment);
      if (credentials.status !== 'configured' || !('blockrunApiKey' in credentials)) {
        throw requestError('authentication', 'BlockRun credentials are not configured.');
      }
      const apiKey = credentials.blockrunApiKey;
      let requestBody: string;
      try {
        requestBody = JSON.stringify({
          model: request.modelId,
          messages: request.messages,
          max_tokens: request.maxOutputTokens,
          chat_template_kwargs: { enable_thinking: false },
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
        });
      } catch {
        throw requestError('invalid_request', 'The BlockRun request could not be serialized.');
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
          throw requestError('cancelled', 'The BlockRun request was cancelled.');
        }
        const response = await fetcher(AI_PROVIDERS.blockrun.endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: requestBody,
          signal: controller.signal,
        });
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          if (controller.signal.aborted) {
            throw requestError(
              timeoutExpired ? 'timeout' : 'cancelled',
              timeoutExpired
                ? 'The BlockRun request timed out.'
                : 'The BlockRun request was cancelled.',
              { retryable: timeoutExpired },
            );
          }
          throw requestError('malformed_response', 'BlockRun returned a non-JSON or malformed response.', {
            statusCode: response.status,
          });
        }

        const providerRequestId =
          safeIdentifier(isRecord(body) ? body.id : null, apiKey) ??
          safeIdentifier(response.headers.get('x-request-id'), apiKey) ??
          safeIdentifier(response.headers.get('request-id'), apiKey);
        if (!response.ok) {
          throw classifyHttpError(
            response.status,
            getErrorCode(body, apiKey),
            providerRequestId,
            getRetryAfterMs(response.headers.get('retry-after')),
            getSanitizedUpstreamErrorMessage(body, apiKey),
          );
        }
        if (
          !isRecord(body) ||
          body.model !== request.modelId ||
          !Array.isArray(body.choices) ||
          body.choices.length === 0
        ) {
          throw requestError(
            'malformed_response',
            'BlockRun returned an empty response or a different resolved model.',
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
          throw requestError('malformed_response', 'BlockRun returned a malformed completion.', {
            providerRequestId,
          });
        }
        const text = choice.message.content;
        if (text.trim().length === 0 && choice.finish_reason !== 'length') {
          throw requestError(
            'malformed_response',
            formatEmptyCompletionMessage(
              'BlockRun',
              'blockrun',
              request.modelId,
              choice.finish_reason,
            ),
            { providerRequestId },
          );
        }
        const common = {
          providerId: 'blockrun' as const,
          modelId: request.modelId as EligibleModelId,
          providerRequestId,
          finishReason: choice.finish_reason,
          usage: parseUsage(body.usage),
        };
        if (choice.finish_reason === 'stop') {
          const jsonText = extractJsonObjectText(text);
          try {
            JSON.parse(jsonText);
          } catch {
            throw requestError('malformed_response', 'BlockRun returned invalid JSON for a strict-schema request.', {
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
              : choice.finish_reason === 'tool_calls'
                ? 'tool_call'
                : 'unsupported',
        };
      } catch (error) {
        if (error instanceof ProviderRequestError) throw error;
        if (controller.signal.aborted) {
          throw requestError(
            timeoutExpired ? 'timeout' : 'cancelled',
            timeoutExpired ? 'The BlockRun request timed out.' : 'The BlockRun request was cancelled.',
            { retryable: timeoutExpired },
          );
        }
        throw requestError('transport', 'The BlockRun request failed before a response was received.', {
          retryable: true,
        });
      } finally {
        clearTimeout(timeout);
        request.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
