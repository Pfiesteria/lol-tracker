import { HttpStatus } from '@nestjs/common';
import {
  parseRateLimits,
  RiotRateLimitedError,
  RiotRateLimiter,
} from './rate-limiter';
import type { Clock, RateLimit } from './rate-limiter';

// Time only moves when the limiter sleeps, so waits can be asserted exactly.
class FakeClock implements Clock {
  t = 0;
  sleeps: number[] = [];
  now = () => this.t;
  sleep = (ms: number) => {
    this.sleeps.push(ms);
    this.t += ms;
    return Promise.resolve();
  };
}

// The limiter pads every window by this much (see WINDOW_MARGIN_MS).
const MARGIN = 500;

describe('parseRateLimits', () => {
  it("parses Riot's requests:seconds pairs", () => {
    expect(parseRateLimits('20:1,100:120')).toEqual([
      { count: 20, windowMs: 1_000 },
      { count: 100, windowMs: 120_000 },
    ]);
  });

  it.each([undefined, '', 'abc', '20', '20:0', '0:1', '20:1,x:2'])(
    'returns null for %p',
    (value) => {
      expect(parseRateLimits(value)).toBeNull();
    },
  );
});

describe('RiotRateLimiter', () => {
  let clock: FakeClock;

  const limiter = (limits: RateLimit[]) =>
    new RiotRateLimiter({ initialAppLimits: limits, clock });

  beforeEach(() => {
    clock = new FakeClock();
  });

  it('lets requests through without waiting while under the limit', async () => {
    const l = limiter([{ count: 3, windowMs: 1_000 }]);

    for (let i = 0; i < 3; i++) await l.acquire('americas', 'm');

    expect(clock.sleeps).toEqual([]);
  });

  it('waits until the oldest request leaves the window', async () => {
    const l = limiter([{ count: 3, windowMs: 1_000 }]);

    for (let i = 0; i < 4; i++) await l.acquire('americas', 'm');

    expect(clock.sleeps).toEqual([1_000 + MARGIN]);
  });

  it('enforces every window, not just the shortest', async () => {
    const l = limiter([
      { count: 2, windowMs: 1_000 },
      { count: 3, windowMs: 10_000 },
    ]);

    // Two at t=0; the third waits for the 1s window.
    for (let i = 0; i < 3; i++) await l.acquire('americas', 'm');
    expect(clock.sleeps).toEqual([1_000 + MARGIN]);

    // The fourth fits the 1s window but must wait for the 10s one, which
    // frees up when the first request (t=0) leaves it.
    await l.acquire('americas', 'm');
    expect(clock.sleeps[1]).toBe(10_000 + MARGIN - clock.sleeps[0]);
  });

  it('keeps separate application budgets per routing value', async () => {
    const l = limiter([{ count: 1, windowMs: 1_000 }]);

    await l.acquire('americas', 'm');
    await l.acquire('europe', 'm');

    expect(clock.sleeps).toEqual([]);
  });

  it("throws a 429 instead of waiting past the caller's maxWaitMs", async () => {
    const l = limiter([{ count: 1, windowMs: 60_000 }]);
    await l.acquire('americas', 'm');

    const attempt = l.acquire('americas', 'm', { maxWaitMs: 5_000 });

    await expect(attempt).rejects.toBeInstanceOf(RiotRateLimitedError);
    await expect(attempt).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      retryAfterMs: 60_000 + MARGIN,
    });
    expect(clock.sleeps).toEqual([]);
  });

  it('switches to the application limits Riot reports', async () => {
    const l = limiter([{ count: 100, windowMs: 1_000 }]);
    l.update('americas', 'm', { appLimit: '1:5' });

    await l.acquire('americas', 'm');
    await l.acquire('americas', 'm');

    expect(clock.sleeps).toEqual([5_000 + MARGIN]);
  });

  it('applies method limits to that method only', async () => {
    const l = limiter([{ count: 100, windowMs: 1_000 }]);
    l.update('americas', 'match-by-id', { methodLimit: '1:10' });

    await l.acquire('americas', 'match-by-id');
    await l.acquire('americas', 'match-ids-by-puuid');
    expect(clock.sleeps).toEqual([]);

    await l.acquire('americas', 'match-by-id');
    expect(clock.sleeps).toEqual([10_000 + MARGIN]);
  });

  it('ignores malformed limit headers', async () => {
    const l = limiter([{ count: 1, windowMs: 1_000 }]);
    l.update('americas', 'm', { appLimit: 'garbage' });

    await l.acquire('americas', 'm');
    await l.acquire('americas', 'm');

    expect(clock.sleeps).toEqual([1_000 + MARGIN]);
  });

  it('pauses every method after an application-level 429', async () => {
    const l = limiter([{ count: 100, windowMs: 1_000 }]);
    l.penalize('americas', 'match-by-id', 'application', 7_000);

    await l.acquire('americas', 'match-ids-by-puuid');

    expect(clock.sleeps).toEqual([7_000]);
  });

  it('pauses only the method after a method-level 429', async () => {
    const l = limiter([{ count: 100, windowMs: 1_000 }]);
    l.penalize('americas', 'match-by-id', 'method', 7_000);

    await l.acquire('americas', 'match-ids-by-puuid');
    expect(clock.sleeps).toEqual([]);

    await l.acquire('americas', 'match-by-id');
    expect(clock.sleeps).toEqual([7_000]);
  });

  it('pauses for a default second when a 429 has no Retry-After', async () => {
    const l = limiter([{ count: 100, windowMs: 1_000 }]);
    l.penalize('americas', 'm', 'service', undefined);

    await l.acquire('americas', 'm');

    expect(clock.sleeps).toEqual([1_000]);
  });

  it('dates a request by when Riot answered it', async () => {
    const l = limiter([{ count: 1, windowMs: 10_000 }]);

    const finish = await l.acquire('americas', 'm');
    clock.t += 3_000; // Riot took 3s to answer.
    finish();
    finish(); // A second call changes nothing.
    await l.acquire('americas', 'm');

    // The window runs from the answer, not from when it was sent.
    expect(clock.sleeps).toEqual([10_000 + MARGIN]);
  });

  it('holds the slot while a request is in flight', async () => {
    const l = limiter([{ count: 1, windowMs: 10_000 }]);
    await l.acquire('americas', 'm'); // Not answered yet.

    await expect(
      l.acquire('americas', 'm', { maxWaitMs: 1_000 }),
    ).rejects.toBeInstanceOf(RiotRateLimitedError);
  });

  describe('background calls', () => {
    const background = { priority: 'background' as const };

    it('use only part of each limit', async () => {
      const l = limiter([{ count: 10, windowMs: 1_000 }]);

      for (let i = 0; i < 8; i++) await l.acquire('americas', 'm', background);
      expect(clock.sleeps).toEqual([]);

      await l.acquire('americas', 'm', background);
      expect(clock.sleeps).toEqual([1_000 + MARGIN]);
    });

    it('leave the rest of the limit to interactive calls', async () => {
      const l = limiter([{ count: 10, windowMs: 1_000 }]);

      for (let i = 0; i < 8; i++) {
        await l.acquire('americas', 'match-by-id', background);
      }
      await l.acquire('americas', 'account-by-riot-id');
      await l.acquire('americas', 'account-by-riot-id');
      expect(clock.sleeps).toEqual([]);

      // Now the limit is full for everyone.
      await l.acquire('americas', 'account-by-riot-id');
      expect(clock.sleeps).toEqual([1_000 + MARGIN]);
    });

    it('can still send under a limit of one', async () => {
      const l = limiter([{ count: 1, windowMs: 1_000 }]);

      await l.acquire('americas', 'm', background);

      expect(clock.sleeps).toEqual([]);
    });
  });

  describe('configured cap', () => {
    const capped = (caps: RateLimit[]) =>
      new RiotRateLimiter({
        initialAppLimits: [{ count: 100, windowMs: 1_000 }],
        appCaps: caps,
        clock,
      });

    it("is enforced on top of Riot's limits", async () => {
      const l = capped([{ count: 2, windowMs: 10_000 }]);

      for (let i = 0; i < 3; i++) await l.acquire('americas', 'm');

      expect(clock.sleeps).toEqual([10_000 + MARGIN]);
    });

    it('stays in force after Riot reports its own limits', async () => {
      const l = capped([{ count: 2, windowMs: 10_000 }]);
      l.update('americas', 'm', { appLimit: '500:10' });

      for (let i = 0; i < 3; i++) await l.acquire('americas', 'm');

      expect(clock.sleeps).toEqual([10_000 + MARGIN]);
    });

    it('applies to each region separately', async () => {
      const l = capped([{ count: 1, windowMs: 10_000 }]);

      await l.acquire('americas', 'm');
      await l.acquire('europe', 'm');

      expect(clock.sleeps).toEqual([]);
    });
  });

  describe("Riot's usage counts", () => {
    it('records requests Riot counted that this process did not send', async () => {
      // E.g. ones sent before the API restarted.
      const l = limiter([{ count: 10, windowMs: 120_000 }]);
      await l.acquire('americas', 'm');
      l.update('americas', 'm', { appCount: '8:120' });

      // Riot has counted 8 of 10, so two more fit.
      await l.acquire('americas', 'm');
      await l.acquire('americas', 'm');
      expect(clock.sleeps).toEqual([]);

      await l.acquire('americas', 'm');
      expect(clock.sleeps).toEqual([120_000 + MARGIN]);
    });

    it("doesn't let them fill windows where Riot didn't count them", async () => {
      const l = limiter([
        { count: 5, windowMs: 1_000 },
        { count: 50, windowMs: 120_000 },
      ]);
      await l.acquire('americas', 'm');
      l.update('americas', 'm', { appCount: '1:1,40:120' });

      // The 1s window still has room for four more.
      for (let i = 0; i < 4; i++) await l.acquire('americas', 'm');

      expect(clock.sleeps).toEqual([]);
    });

    it('lets them expire within the window Riot counted them in', async () => {
      const l = limiter([
        { count: 5, windowMs: 1_000 },
        { count: 50, windowMs: 120_000 },
      ]);
      await l.acquire('americas', 'm');
      l.update('americas', 'm', { appCount: '1:1,50:120' });

      await l.acquire('americas', 'm');

      expect(clock.sleeps).toHaveLength(1);
      expect(clock.sleeps[0]).toBeGreaterThan(115_000);
      expect(clock.sleeps[0]).toBeLessThanOrEqual(120_000 + MARGIN);
    });

    it('ignores a lower count, since our requests may still be in flight', async () => {
      const l = limiter([{ count: 3, windowMs: 1_000 }]);
      await l.acquire('americas', 'm');
      await l.acquire('americas', 'm');
      l.update('americas', 'm', { appCount: '1:1' });

      await l.acquire('americas', 'm');
      expect(clock.sleeps).toEqual([]);

      await l.acquire('americas', 'm');
      expect(clock.sleeps).toEqual([1_000 + MARGIN]);
    });

    it('corrects per-method usage too', async () => {
      const l = limiter([{ count: 100, windowMs: 1_000 }]);
      l.update('americas', 'match-by-id', {
        methodLimit: '3:10',
        methodCount: '3:10',
      });

      await l.acquire('americas', 'match-ids-by-puuid');
      expect(clock.sleeps).toEqual([]);

      await l.acquire('americas', 'match-by-id');
      expect(clock.sleeps).toEqual([10_000 + MARGIN]);
    });
  });
});
