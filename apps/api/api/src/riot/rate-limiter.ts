import { Logger } from '@nestjs/common';
import { RetryableHttpException } from '../common/retryable-http.exception';

export type RateLimit = { count: number; windowMs: number };

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// Injection token for the clock, so tests can control time.
export const RIOT_CLOCK = Symbol('RIOT_CLOCK');

// Development keys allow 20 requests per second and 100 per two minutes.
// Real limits are learned from response headers after the first request.
export const DEV_KEY_APP_LIMITS: RateLimit[] = [
  { count: 20, windowMs: 1_000 },
  { count: 100, windowMs: 120_000 },
];

// Extra time added to each window, so clock skew and network jitter don't
// push a request into a window Riot still considers full.
const WINDOW_MARGIN_MS = 250;

// Used when a 429 arrives without a Retry-After header.
const DEFAULT_PENALTY_MS = 1_000;

// Thrown (as a 429) when a request would exceed the rate limit and the
// caller can't wait that long.
export class RiotRateLimitedError extends RetryableHttpException {
  constructor(retryAfterMs: number) {
    super(
      `Riot API rate limit reached; retry after ${Math.ceil(retryAfterMs / 1000)}s`,
      retryAfterMs,
    );
  }
}

// Parses Riot's limit format: comma-separated "requests:seconds" pairs,
// e.g. "20:1,100:120". Returns null for anything malformed.
export function parseRateLimits(
  value: string | undefined | null,
): RateLimit[] | null {
  if (!value) return null;
  const limits = value.split(',').map((pair) => {
    const [count, seconds] = pair.trim().split(':').map(Number);
    return { count, windowMs: seconds * 1000 };
  });
  const valid = limits.every(
    (l) => Number.isInteger(l.count) && l.count > 0 && l.windowMs > 0,
  );
  return valid ? limits : null;
}

type Bucket = {
  limits: RateLimit[];
  // Send times within the longest window, oldest first.
  sent: number[];
  // Set by a 429: no requests before this time.
  blockedUntil: number;
};

// Keeps Riot API usage within the key's limits, inside this process.
// Riot limits each routing value separately, at two levels: the whole
// application, and each endpoint ("method"). A request needs a free slot in
// both. Callers wait for a slot, up to a maximum they choose.
export class RiotRateLimiter {
  private readonly logger = new Logger(RiotRateLimiter.name);
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly initialAppLimits: RateLimit[] = DEV_KEY_APP_LIMITS,
    private readonly clock: Clock = systemClock,
  ) {}

  // Waits until a request may be sent, then records it. Throws
  // RiotRateLimitedError if that would take longer than `maxWaitMs`.
  async acquire(
    routing: string,
    method: string,
    { maxWaitMs = Number.POSITIVE_INFINITY }: { maxWaitMs?: number } = {},
  ): Promise<void> {
    const buckets = [
      this.appBucket(routing),
      this.methodBucket(routing, method),
    ];
    const deadline = this.clock.now() + maxWaitMs;

    for (;;) {
      const now = this.clock.now();
      const wait = Math.max(...buckets.map((b) => this.waitTime(b, now)));

      if (wait <= 0) {
        for (const b of buckets) b.sent.push(now);
        return;
      }
      if (now + wait > deadline) throw new RiotRateLimitedError(wait);

      this.logger.debug(`Waiting ${wait}ms for a ${routing} ${method} slot`);
      await this.clock.sleep(wait);
    }
  }

  // Replaces the limits with the ones Riot reports in its response headers.
  update(
    routing: string,
    method: string,
    headers: { appLimit?: string; methodLimit?: string },
  ): void {
    const appLimits = parseRateLimits(headers.appLimit);
    const app = this.appBucket(routing);
    if (appLimits && !sameLimits(appLimits, app.limits)) {
      this.logger.log(
        `Riot ${routing} application limits: ${headers.appLimit}`,
      );
      app.limits = appLimits;
    }

    const methodLimits = parseRateLimits(headers.methodLimit);
    if (methodLimits) this.methodBucket(routing, method).limits = methodLimits;
  }

  // Blocks the bucket a 429 names (`X-Rate-Limit-Type`) for `retryAfterMs`.
  // Application limits block every method; method and service limits only
  // the method that was called.
  penalize(
    routing: string,
    method: string,
    limitType: string | undefined,
    retryAfterMs: number | undefined,
  ): void {
    const bucket =
      limitType === 'application'
        ? this.appBucket(routing)
        : this.methodBucket(routing, method);
    const until = this.clock.now() + (retryAfterMs ?? DEFAULT_PENALTY_MS);
    bucket.blockedUntil = Math.max(bucket.blockedUntil, until);
    this.logger.warn(
      `Riot ${routing} ${limitType ?? 'unknown'} limit hit on ${method}; pausing ${until - this.clock.now()}ms`,
    );
  }

  private waitTime(bucket: Bucket, now: number): number {
    const longest = Math.max(0, ...bucket.limits.map((l) => l.windowMs));
    bucket.sent = bucket.sent.filter(
      (t) => t > now - longest - WINDOW_MARGIN_MS,
    );

    let wait = bucket.blockedUntil - now;
    for (const { count, windowMs } of bucket.limits) {
      const inWindow = bucket.sent.filter(
        (t) => t > now - windowMs - WINDOW_MARGIN_MS,
      );
      if (inWindow.length >= count) {
        // The request that has to leave the window before another fits.
        const blocking = inWindow[inWindow.length - count];
        wait = Math.max(wait, blocking + windowMs + WINDOW_MARGIN_MS - now);
      }
    }
    return wait;
  }

  private appBucket(routing: string): Bucket {
    return this.bucket(`app:${routing}`, this.initialAppLimits);
  }

  // Method limits are unknown until Riot reports them.
  private methodBucket(routing: string, method: string): Bucket {
    return this.bucket(`method:${routing}:${method}`, []);
  }

  private bucket(key: string, limits: RateLimit[]): Bucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { limits: [...limits], sent: [], blockedUntil: 0 };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }
}

function sameLimits(a: RateLimit[], b: RateLimit[]): boolean {
  return (
    a.length === b.length &&
    a.every((l, i) => l.count === b[i].count && l.windowMs === b[i].windowMs)
  );
}
