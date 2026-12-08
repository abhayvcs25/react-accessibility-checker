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

  it('serializes calls that together exceed 1000 OTPM in rac:ai:otpm:<model>', async () => {
    let usedTokens = 0;
    redisMock.eval.mockImplementation(
      async (script: string, _numKeys: number, key: string, _member: string, tokens: number, _windowMs: number, limit: number) => {
        expect(script).toContain("redis.call('ZADD'");
        expect(key).toBe('rac:ai:otpm:qwen/qwen3.8-27b');
        if (usedTokens + tokens > limit) {
          // Simulate window full on first check for second call, then cleared
          usedTokens = 0;
          return 25;
        }
        usedTokens += tokens;
        return 0;
      },
    );

    const quota = new SharedAiRedisQuota('redis://test');
    const firstWait = await quota.reserveOutputTokens('qwen/qwen3.8-27b', 600, 60_000, 1_000);
    expect(firstWait).toBe(0);

    // Second 600-token call exceeds 1000 OTPM, so reserveOutputTokens returns wait time (> 0)
    // and waitForOutputTokenBudget serializes it until the window clears.
    await quota.waitForOutputTokenBudget('qwen/qwen3.8-27b', 600, 1_000, 60_000);
    expect(redisMock.eval).toHaveBeenCalledTimes(3);
    await quota.close();
  });
});
