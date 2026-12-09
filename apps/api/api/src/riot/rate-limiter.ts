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
// Riot's response headers replace these after the first request.
export const DEV_KEY_APP_LIMITS: RateLimit[] = [
  { count: 20, windowMs: 1_000 },
  { count: 100, windowMs: 120_000 },
];

// Interactive calls are ones a user is waiting on, such as an account
// lookup. Background calls (sync jobs) may only use part of each limit, so
// a long sync never leaves a lookup without budget.
export type CallPriority = 'interactive' | 'background';
export const BACKGROUND_SHARE = 0.8;

// Extra time added to each window. Riot's window for a request can start
// later than we date it: measured against the dev key, a request was still
// counted 300ms past its window after being sent, i.e. after Riot had
// already answered it. Requests are dated by Riot's answer (see acquire),
// and this covers what's left plus network jitter.
const WINDOW_MARGIN_MS = 500;

// Marks a request as answered (or failed); see RiotRateLimiter.acquire.
export type FinishRequest = () => void;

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

// Parses Riot's "count:seconds" pairs, e.g. "20:1,100:120". The same format
// carries limits (X-App-Rate-Limit) and usage (X-App-Rate-Limit-Count).
// Returns null for anything malformed.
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

export type RateLimitHeaders = {
  // X-App-Rate-Limit / X-Method-Rate-Limit: the limits.
  appLimit?: string;
  methodLimit?: string;
  // X-App-Rate-Limit-Count / X-Method-Rate-Limit-Count: what Riot has
  // counted so far in each window, including the request just answered.
  appCount?: string;
  methodCount?: string;
};

export type RiotRateLimiterOptions = {
  // Application limits assumed until Riot reports the real ones.
  initialAppLimits?: RateLimit[];
  // Extra application limits enforced on top of Riot's, e.g. to leave room
  // for another app or environment using the same key. Applies per region.
  appCaps?: RateLimit[];
  clock?: Clock;
};

type Bucket = {
  // Riot's limits for this bucket.
  limits: RateLimit[];
  // Our own caps, enforced as well.
  caps: RateLimit[];
  // Send times within the longest window, oldest first.
  sent: number[];
  // Set by a 429: no requests before this time.
  blockedUntil: number;
};

// Keeps Riot API usage within the key's limits. Riot limits each routing
// value separately, at two levels: the whole application, and each endpoint
// ("method"). A request needs a free slot in both. Callers wait for a slot,
// up to a maximum they choose.
//
// Usage is tracked in this process, and corrected from the counts Riot
// reports, so requests made before a restart or by another process using the
// same key are accounted for after the next response.
export class RiotRateLimiter {
  private readonly logger = new Logger(RiotRateLimiter.name);
  private readonly buckets = new Map<string, Bucket>();
  private readonly initialAppLimits: RateLimit[];
  private readonly appCaps: RateLimit[];
  private readonly clock: Clock;

  constructor({
    initialAppLimits = DEV_KEY_APP_LIMITS,
    appCaps = [],
    clock = systemClock,
  }: RiotRateLimiterOptions = {}) {
    this.initialAppLimits = initialAppLimits;
    this.appCaps = appCaps;
    this.clock = clock;
    if (appCaps.length > 0) {
      this.logger.log(
        `Capping Riot usage at ${formatLimits(appCaps)} per region, on top of Riot's limits`,
      );
    }
  }

  // Waits until a request may be sent, then reserves a slot for it. Throws
  // RiotRateLimitedError if that would take longer than `maxWaitMs`.
  //
  // Call the returned function once Riot has answered or the request has
  // failed. The request is then dated by that moment rather than by when it
  // was sent, since Riot's window for it can start that late.
  async acquire(
    routing: string,
    method: string,
    {
      maxWaitMs = Number.POSITIVE_INFINITY,
      priority = 'interactive',
    }: { maxWaitMs?: number; priority?: CallPriority } = {},
  ): Promise<FinishRequest> {
    const buckets = [
      this.appBucket(routing),
      this.methodBucket(routing, method),
    ];
    const share = priority === 'background' ? BACKGROUND_SHARE : 1;
    const deadline = this.clock.now() + maxWaitMs;

    for (;;) {
      const now = this.clock.now();
      const wait = Math.max(
        ...buckets.map((b) => this.waitTime(b, now, share)),
      );

      if (wait <= 0) {
        for (const b of buckets) b.sent.push(now);
        let finished = false;
        return () => {
          if (finished) return;
          finished = true;
          const answeredAt = this.clock.now();
          for (const b of buckets) redate(b, now, answeredAt);
        };
      }
      if (now + wait > deadline) throw new RiotRateLimitedError(wait);

      this.logger.debug(
        `Waiting ${wait}ms for a ${routing} ${method} slot (${priority})`,
      );
      await this.clock.sleep(wait);
    }
  }

  // Applies the rate-limit headers of a Riot response: its limits replace
  // ours, and its counts correct our record of what has been sent.
  update(routing: string, method: string, headers: RateLimitHeaders): void {
    const app = this.appBucket(routing);
    const perMethod = this.methodBucket(routing, method);

    const appLimits = parseRateLimits(headers.appLimit);
    if (appLimits && !sameLimits(appLimits, app.limits)) {
      this.logger.log(
        `Riot ${routing} application limits: ${headers.appLimit}`,
      );
      app.limits = appLimits;
    }
    const methodLimits = parseRateLimits(headers.methodLimit);
    if (methodLimits) perMethod.limits = methodLimits;

    this.reconcile(app, `${routing} application`, headers.appCount);
    this.reconcile(perMethod, `${routing} ${method}`, headers.methodCount);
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

  // When Riot has counted more requests in a window than we have recorded
  // (we restarted, or something else uses the key), records the difference.
  // The extra requests are dated just outside every shorter window, so they
  // count only where Riot says they belong. Recording them as recent makes
  // them expire later than Riot's do, which errs on the side of waiting.
  // A lower count from Riot is ignored: our requests may still be in flight.
  private reconcile(bucket: Bucket, label: string, countHeader?: string) {
    const counts = parseRateLimits(countHeader);
    if (!counts) return;

    const now = this.clock.now();
    const byWindow = [...counts].sort((a, b) => a.windowMs - b.windowMs);
    let added = 0;
    let shorterWindowMs = 0;

    for (const { count, windowMs } of byWindow) {
      const recorded = this.inWindow(bucket, now, windowMs).length;
      const missing = count - recorded;
      if (missing > 0) {
        const at = shorterWindowMs
          ? now - shorterWindowMs - WINDOW_MARGIN_MS - 1
          : now;
        for (let i = 0; i < missing; i++) bucket.sent.push(at);
        added += missing;
      }
      shorterWindowMs = windowMs;
    }

    if (added > 0) {
      bucket.sent.sort((a, b) => a - b);
      this.logger.debug(
        `Riot counts ${added} more ${label} requests than this process sent; recorded them`,
      );
    }
  }

  private waitTime(bucket: Bucket, now: number, share: number): number {
    const windows = [...bucket.limits, ...bucket.caps];
    const longest = Math.max(0, ...windows.map((l) => l.windowMs));
    bucket.sent = bucket.sent.filter(
      (t) => t > now - longest - WINDOW_MARGIN_MS,
    );

    let wait = bucket.blockedUntil - now;
    for (const { count, windowMs } of windows) {
      const allowed = Math.max(1, Math.floor(count * share));
      const inWindow = this.inWindow(bucket, now, windowMs);
      if (inWindow.length >= allowed) {
        // The request that has to leave the window before another fits.
        const blocking = inWindow[inWindow.length - allowed];
        wait = Math.max(wait, blocking + windowMs + WINDOW_MARGIN_MS - now);
      }
    }
    return wait;
  }

  private inWindow(bucket: Bucket, now: number, windowMs: number): number[] {
    return bucket.sent.filter((t) => t > now - windowMs - WINDOW_MARGIN_MS);
  }

  private appBucket(routing: string): Bucket {
    return this.bucket(`app:${routing}`, this.initialAppLimits, this.appCaps);
  }

  // Method limits are unknown until Riot reports them.
  private methodBucket(routing: string, method: string): Bucket {
    return this.bucket(`method:${routing}:${method}`, [], []);
  }

  private bucket(key: string, limits: RateLimit[], caps: RateLimit[]): Bucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { limits: [...limits], caps, sent: [], blockedUntil: 0 };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }
}

// Moves one request's record from `from` to `to`, keeping send times in
// order. A record already dropped as too old is added back at `to`.
function redate(bucket: Bucket, from: number, to: number) {
  const i = bucket.sent.indexOf(from);
  if (i >= 0) bucket.sent.splice(i, 1);
  bucket.sent.push(to);
  const n = bucket.sent.length;
  if (n > 1 && bucket.sent[n - 2] > bucket.sent[n - 1]) {
    bucket.sent.sort((a, b) => a - b);
  }
}

function sameLimits(a: RateLimit[], b: RateLimit[]): boolean {
  return (
    a.length === b.length &&
    a.every((l, i) => l.count === b[i].count && l.windowMs === b[i].windowMs)
  );
}

function formatLimits(limits: RateLimit[]): string {
  return limits.map((l) => `${l.count}:${l.windowMs / 1000}`).join(',');
}
