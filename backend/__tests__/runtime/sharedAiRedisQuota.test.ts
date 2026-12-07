import { afterEach, describe, expect, it, vi } from 'vitest';

const redisMock = vi.hoisted(() => ({
  eval: vi.fn(),
  quit: vi.fn().mockResolvedValue('OK'),
}));

vi.mock('ioredis', () => ({
  Redis: vi.fn(() => redisMock),
}));

import { SharedAiRedisQuota } from '../../src/runtime/queueRuntime.js';

afterEach(() => {
  vi.clearAllMocks();
});

describe('shared AI Redis quota', () => {
  it('uses the same atomic sliding-window limit for every SEA-LION model', async () => {
    redisMock.eval.mockResolvedValue(0);
    const quota = new SharedAiRedisQuota('redis://test');

    await quota.waitForProviderRequest('sea-lion');

    expect(redisMock.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('ZREMRANGEBYSCORE'"),
      1,
      'rac:ai:requests:sea-lion',
      expect.any(String),
      10,
    );
    expect(redisMock.eval.mock.calls[0][0]).toContain("redis.call('TIME')");
    await quota.close();
  });

  it('waits for the Redis-provided retry interval before admitting a request', async () => {
    redisMock.eval
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(0);
    const quota = new SharedAiRedisQuota('redis://test');

    await quota.waitForProviderRequest('sea-lion');

    expect(redisMock.eval).toHaveBeenCalledTimes(2);
    await quota.close();
  });

  it('does not impose SEA-LION rate limiting on other providers', async () => {
    const quota = new SharedAiRedisQuota('redis://test');

    await quota.waitForProviderRequest('groq');

    expect(redisMock.eval).not.toHaveBeenCalled();
    await quota.close();
  });
});
