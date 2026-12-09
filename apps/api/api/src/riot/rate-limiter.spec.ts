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
const MARGIN = 250;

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

  const limiter = (limits: RateLimit[]) => new RiotRateLimiter(limits, clock);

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
});
