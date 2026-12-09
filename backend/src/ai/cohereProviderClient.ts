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
  formatUpstreamHttpErrorMessage,
  getSanitizedUpstreamErrorMessage,
} from './providerErrorUtils.js';

export const COHERE_MIN_REQUEST_TIMEOUT_MS = 120_000;

const COHERE_MODEL_IDS = [
  'command-a-plus-05-2026',
  'command-a-03-2025',
  'command-r-plus-08-2024',
] as const satisfies readonly CandidateModelId[];

interface CohereClientOptions {
  fetcher?: typeof fetch;
  environment?: NodeJS.ProcessEnv;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSupportedModel(
  modelId: CandidateModelId,
): modelId is (typeof COHERE_MODEL_IDS)[number] {
  return COHERE_MODEL_IDS.some((id) => id === modelId);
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
    providerId: 'cohere',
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
  if (!isRecord(value)) return null;
  const code = value.code ?? value.type;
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
    throw requestError('malformed_response', 'Cohere returned malformed usage data.');
  }
  const tokens = isRecord(value.tokens) ? value.tokens : value.billed_units;
  if (!isRecord(tokens)) {
    return {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unknown',
    };
  }
  const parseCount = (count: unknown): number | null => {
    if (count === undefined || count === null) return null;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw requestError('malformed_response', 'Cohere returned malformed usage data.');
    }
    return count;
  };
  const inputTokens = parseCount(tokens.input_tokens);
  const outputTokens = parseCount(tokens.output_tokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens:
      inputTokens === null || outputTokens === null
        ? null
        : inputTokens + outputTokens,
    source: inputTokens !== null || outputTokens !== null ? 'provider' : 'unknown',
  };
}

function classifyHttpError(
  statusCode: number,
  providerCode: string | null,
  providerRequestId: string | null,
  retryAfterMs: number | null,
  upstreamMessage: string | null = null,
): ProviderRequestError {
  const options = { statusCode, providerCode, providerRequestId };
  if (statusCode === 429) {
    return requestError(
      'rate_limited',
      formatUpstreamHttpErrorMessage('Cohere rate limit was reached.', statusCode, upstreamMessage),
      {
        ...options,
        retryable: true,
        retryAfterMs,
      },
    );
  }
  if (statusCode === 401 || statusCode === 403 || statusCode === 498) {
    return requestError(
      'authentication',
      formatUpstreamHttpErrorMessage('Cohere rejected the credentials.', statusCode, upstreamMessage),
      options,
    );
  }
  if (statusCode === 402) {
    return requestError(
      'billing_required',
      formatUpstreamHttpErrorMessage('Cohere requires an eligible API key.', statusCode, upstreamMessage),
      options,
    );
  }
  if ([400, 404, 413, 422].includes(statusCode)) {
    return requestError(
      'invalid_request',
      formatUpstreamHttpErrorMessage('Cohere rejected the request.', statusCode, upstreamMessage),
      options,
    );
  }
  if (statusCode === 499) {
    return requestError(
      'cancelled',
      formatUpstreamHttpErrorMessage('Cohere cancelled the request.', statusCode, upstreamMessage),
      options,
    );
  }
  if (statusCode >= 500) {
    return requestError(
      'unavailable',
      formatUpstreamHttpErrorMessage('Cohere is temporarily unavailable.', statusCode, upstreamMessage),
      {
        ...options,
        retryable: true,
        retryAfterMs,
      },
    );
  }
  return requestError(
    'unknown',
    formatUpstreamHttpErrorMessage('Cohere returned an unsuccessful response.', statusCode, upstreamMessage),
    options,
  );
}

function getTextContent(message: unknown): string | null {
  if (!isRecord(message)) return null;
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return null;
  const textBlocks = message.content.filter(
    (block): block is Record<string, unknown> =>
      isRecord(block) && block.type === 'text' && typeof block.text === 'string',
  );
  return textBlocks.length > 0
    ? textBlocks.map(({ text }) => String(text)).join('\n')
    : null;
}

export function createCohereProviderAdapter(
  options: CohereClientOptions = {},
): ProviderAdapter {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const environment = options.environment ?? process.env;

  return {
    providerId: 'cohere',
    async complete(request) {
      const modelId: CandidateModelId = request.modelId;
      if (!isSupportedModel(modelId)) {
        throw requestError('invalid_request', 'This Cohere model is not enabled in the adapter.');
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
        throw requestError('invalid_request', 'The Cohere request is incomplete or exceeds configured limits.');
      }

      const credentials = getProviderCredentials('cohere', environment);
      if (credentials.status !== 'configured' || !('cohereApiKey' in credentials)) {
        throw requestError('authentication', 'Cohere credentials are not configured.');
      }
      const apiKey = credentials.cohereApiKey;
      let requestBody: string;
      try {
        requestBody = JSON.stringify({
          stream: false,
          model: request.modelId,
          messages: request.messages,
          max_tokens: request.maxOutputTokens,
          ...(request.modelId === 'command-a-plus-05-2026'
            ? { thinking: { type: 'enabled' } }
            : request.modelId.startsWith('command-a-')
              ? { thinking: { type: 'disabled' } }
            : {}),
          response_format: {
            type: 'json_object',
            schema: request.responseSchema.schema,
          },
        });
      } catch {
        throw requestError('invalid_request', 'The Cohere request could not be serialized.');
      }

      const controller = new AbortController();
      let timeoutExpired = false;
      const timeout = setTimeout(() => {
        timeoutExpired = true;
        controller.abort();
      }, Math.max(request.timeoutMs, COHERE_MIN_REQUEST_TIMEOUT_MS));
      const onAbort = () => controller.abort();
      request.signal?.addEventListener('abort', onAbort, { once: true });
      if (request.signal?.aborted) controller.abort();

      try {
        if (controller.signal.aborted && !timeoutExpired) {
          throw requestError('cancelled', 'The Cohere request was cancelled.');
        }
        const response = await fetcher(AI_PROVIDERS.cohere.endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            accept: 'application/json',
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
              timeoutExpired ? 'The Cohere request timed out.' : 'The Cohere request was cancelled.',
              { retryable: timeoutExpired },
            );
          }
          throw requestError('malformed_response', 'Cohere returned a malformed response.', {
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
          typeof body.finish_reason !== 'string' ||
          !isRecord(body.message)
        ) {
          throw requestError('malformed_response', 'Cohere returned a malformed completion.', {
            providerRequestId,
          });
        }
        if (typeof body.model === 'string' && body.model !== request.modelId) {
          throw requestError(
            'malformed_response',
            'Cohere reported a different resolved model than the assignment.',
            { providerRequestId },
          );
        }
        const text = getTextContent(body.message);
        if (text === null || !text.trim()) {
          throw requestError(
            'malformed_response',
            formatEmptyCompletionMessage(
              'Cohere',
              'cohere',
              request.modelId,
              body.finish_reason,
            ),
            { providerRequestId },
          );
        }
        const common = {
          providerId: 'cohere' as const,
          modelId: request.modelId as EligibleModelId,
          providerRequestId,
          finishReason: body.finish_reason,
          usage: parseUsage(body.usage),
        };
        if (body.finish_reason === 'COMPLETE' || body.finish_reason === 'STOP_SEQUENCE') {
          const jsonText = extractJsonObjectText(text);
          try {
            JSON.parse(jsonText);
          } catch {
            throw requestError('malformed_response', 'Cohere returned invalid JSON for a JSON Schema request.', {
              providerRequestId,
            });
          }
          return { ...common, status: 'complete', text: jsonText } satisfies ProviderCompletion;
        }
        return {
          ...common,
          status: 'incomplete',
          text,
          reason: body.finish_reason === 'MAX_TOKENS'
            ? 'length'
            : body.finish_reason === 'TOOL_CALL'
              ? 'tool_call'
              : 'unsupported',
        };
      } catch (error) {
        if (error instanceof ProviderRequestError) throw error;
        if (controller.signal.aborted) {
          throw requestError(
            timeoutExpired ? 'timeout' : 'cancelled',
            timeoutExpired ? 'The Cohere request timed out.' : 'The Cohere request was cancelled.',
            { retryable: timeoutExpired },
          );
        }
        throw requestError('transport', 'The Cohere request failed before a response was received.', {
          retryable: true,
        });
      } finally {
        clearTimeout(timeout);
        request.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
