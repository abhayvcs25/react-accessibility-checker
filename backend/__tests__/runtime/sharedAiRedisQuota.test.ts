import { afterEach, describe, expect, it, vi } from 'vitest';

const redisMock = vi.hoisted(() => ({
  eval: vi.fn(),
  set: vi.fn(),
  pttl: vi.fn(),
  quit: vi.fn().mockResolvedValue('OK'),
}));

vi.mock('ioredis', () => ({
  Redis: vi.fn(() => redisMock),
}));

import {
  SharedAiRedisQuota,
  submitAiTargetResult,
} from '../../src/runtime/queueRuntime.js';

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

  it('waits for an active model lease and retries reservation instead of failing', async () => {
    redisMock.set
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('OK');
    redisMock.pttl.mockResolvedValueOnce(1);
    const quota = new SharedAiRedisQuota('redis://test');

    await quota.reserveWhenAvailable('groq', 'openai/gpt-oss-20b');

    expect(redisMock.set).toHaveBeenCalledTimes(2);
    expect(redisMock.pttl).toHaveBeenCalledWith(
      'rac:ai:active:groq:openai/gpt-oss-20b',
    );
    await quota.close();
  });

  it.each([
    'AI_TARGET_RESULT_ALREADY_RECORDED',
    'AI_TARGET_RESULT_ALREADY_COMPLETED',
    'AI_TARGET_RESULT_STALE_ASSIGNMENT',
  ])('treats the %s HTTP 409 as a harmless no-op', async (code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ code }),
        { status: 409 },
      ),
    );

    await expect(
      submitAiTargetResult(
        'http://backend/result',
        { method: 'POST' },
        undefined,
        fetcher,
      ),
    ).resolves.toBe(true);
  });

  it('does not treat unrecognized HTTP 409 responses as completed results', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ error: 'AI target result is stale or invalid.' }),
        { status: 409 },
      ),
    );

    await expect(
      submitAiTargetResult(
        'http://backend/result',
        { method: 'POST' },
        undefined,
        fetcher,
      ),
    ).rejects.toThrow('HTTP 409');
  });
});
