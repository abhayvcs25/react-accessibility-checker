export type AssessmentMode = 'local' | 'distributed';

export function getAssessmentMode(
  environment: NodeJS.ProcessEnv = process.env,
): AssessmentMode {
  const value = (environment.ASSESSMENT_MODE ?? 'local').trim().toLowerCase();
  if (value === 'local' || value === 'distributed') {
    return value;
  }
  throw new Error(
    `ASSESSMENT_MODE must be "local" or "distributed"; received "${value}".`,
  );
}

export function requireDistributedRuntimeConfig(
  environment: NodeJS.ProcessEnv = process.env,
): { redisUrl: string; internalToken: string } {
  const redisUrl = environment.REDIS_URL?.trim();
  const internalToken = environment.INTERNAL_WORKER_TOKEN?.trim();
  if (!redisUrl) {
    throw new Error('Distributed mode requires REDIS_URL.');
  }
  if (!internalToken || internalToken.length < 32) {
    throw new Error(
      'Distributed mode requires INTERNAL_WORKER_TOKEN with at least 32 characters.',
    );
  }
  return { redisUrl, internalToken };
}
