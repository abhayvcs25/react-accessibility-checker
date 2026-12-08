import { describe, expect, it } from 'vitest';
import {
  getAssessmentMode,
  requireDistributedRuntimeConfig,
} from '../../src/runtime/assessmentMode.js';

describe('assessment runtime mode', () => {
  it('defaults to distributed and rejects local or unknown values', () => {
    expect(getAssessmentMode({})).toBe('distributed');
    expect(getAssessmentMode({ ASSESSMENT_MODE: 'distributed' })).toBe('distributed');
    expect(() => getAssessmentMode({ ASSESSMENT_MODE: 'local' })).toThrow(
      'ASSESSMENT_MODE must be "distributed"',
    );
    expect(() => getAssessmentMode({ ASSESSMENT_MODE: 'auto' })).toThrow(
      'ASSESSMENT_MODE must be "distributed"',
    );
  });

  it('requires Redis and a strong internal worker token in distributed mode', () => {
    expect(() =>
      requireDistributedRuntimeConfig({}),
    ).toThrow('requires REDIS_URL');
    expect(() =>
      requireDistributedRuntimeConfig({
        REDIS_URL: 'redis://redis:6379',
        INTERNAL_WORKER_TOKEN: 'short',
      }),
    ).toThrow('at least 32 characters');
  });

  it('accepts the distributed runtime configuration', () => {
    expect(requireDistributedRuntimeConfig({
      REDIS_URL: 'redis://redis:6379',
      INTERNAL_WORKER_TOKEN: 'x'.repeat(32),
    })).toEqual({
      redisUrl: 'redis://redis:6379',
      internalToken: 'x'.repeat(32),
    });
  });
});
