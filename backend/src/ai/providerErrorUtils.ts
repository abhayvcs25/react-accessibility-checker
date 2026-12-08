function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function formatEmptyCompletionMessage(
  providerName: string,
  providerId: string,
  modelId: string,
  finishReason: string | null,
): string {
  const reason = (finishReason ?? 'null')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${providerName} returned an empty completion (finish_reason=${reason}; providerId=${providerId}; modelId=${modelId}).`;
}

export function formatUpstreamHttpErrorMessage(
  baseMessage: string,
  statusCode: number,
  upstreamMessage: string | null,
): string {
  return upstreamMessage
    ? `${baseMessage} (HTTP ${statusCode}): ${upstreamMessage}`
    : baseMessage;
}

export function getSanitizedUpstreamErrorMessage(
  value: unknown,
  secret: string,
): string | null {
  const root = isRecord(value) ? value : null;
  const firstArrayError =
    root && Array.isArray(root.errors) && isRecord(root.errors[0])
      ? root.errors[0]
      : null;
  const error =
    root && isRecord(root.error)
      ? root.error
      : firstArrayError ?? root;
  const message =
    error?.message ??
    error?.detail ??
    error?.error_description ??
    (typeof value === 'string' ? value : null);
  if (typeof message !== 'string') return null;

  const withoutSecret = secret
    ? message.split(secret).join('[redacted]')
    : message;
  const sanitized = withoutSecret
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|gsk|ghp|gho|ghu|ghs|ghr|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/gi, '[redacted]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 512);

  return sanitized || null;
}
