import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import type { AxiosError, AxiosResponse } from 'axios';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import {
  RIOT_CLOCK,
  RiotRateLimitedError,
  RiotRateLimiter,
} from './rate-limiter';
import type { CallPriority, Clock } from './rate-limiter';
import {
  matchIdsSchema,
  riotAccountSchema,
  riotMatchSchema,
} from './riot.schemas';
import type { RiotAccount, RiotMatch } from './riot.schemas';

// Regional routing values used by account-v1 and match-v5 endpoints.
// This is what an account's `region` is validated against (see CreateAccountDto).
export const REGIONAL_ROUTES = ['americas', 'europe', 'asia', 'sea'] as const;

export type RegionalRoute = (typeof REGIONAL_ROUTES)[number];

export function isRegionalRoute(value: string): value is RegionalRoute {
  return (REGIONAL_ROUTES as readonly string[]).includes(value);
}

// Normalizes a caller-supplied region to a valid regional routing value.
function toRegionalRouting(region: string): string {
  const r = region.toLowerCase();
  return isRegionalRoute(r) ? r : 'americas';
}

export type MatchIdsQuery = {
  // Offset into the player's history (0 = most recent).
  start?: number;
  // How many IDs to return (Riot allows up to 100).
  count?: number;
  // Only matches played at or after this time, in epoch seconds.
  startTime?: number;
  // Only matches played at or before this time, in epoch seconds.
  endTime?: number;
};

// A user is waiting on an account lookup, so it may use the whole rate limit
// but waits at most a few seconds for a slot. Match fetching runs in
// background jobs: it leaves part of each limit free for lookups, and can
// wait out a full two-minute window.
export type CallOptions = { maxWaitMs?: number; priority?: CallPriority };
const INTERACTIVE_MAX_WAIT_MS = 5_000;
const BACKGROUND_MAX_WAIT_MS = 180_000;

// Each request is tried at most this many times. Rate limits (429), server
// errors (5xx), timeouts and network errors are retried; other errors aren't.
const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 500;

type RequestSpec<T> = {
  routing: string;
  // Rate-limit bucket name for the endpoint.
  method: string;
  path: string;
  schema: z.ZodType<T>;
  maxWaitMs: number;
  priority: CallPriority;
  // Message for a failure that isn't otherwise classified.
  failureMessage: string;
  // When set, a 404 becomes a NotFound with this message instead of a 502.
  notFoundMessage?: string;
};

function header(response: AxiosResponse | undefined, name: string) {
  const value: unknown = response?.headers?.[name];
  return typeof value === 'string' ? value : undefined;
}

function isTimeout(error: AxiosError): boolean {
  return (
    !error.response &&
    (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
  );
}

// Errors worth retrying: server errors, timeouts and dropped connections.
function isTransient(error: AxiosError): boolean {
  const status = error.response?.status;
  return status === undefined || status >= 500;
}

@Injectable()
export class RiotService {
  private readonly logger = new Logger(RiotService.name);

  constructor(
    private readonly http: HttpService,
    private readonly limiter: RiotRateLimiter,
    @Inject(RIOT_CLOCK) private readonly clock: Clock,
  ) {}

  async getAccountByRiotId(
    gameName: string,
    tagLine: string,
    region: string,
    {
      maxWaitMs = INTERACTIVE_MAX_WAIT_MS,
      priority = 'interactive',
    }: CallOptions = {},
  ): Promise<RiotAccount> {
    const path = `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(
      gameName.trim(),
    )}/${encodeURIComponent(tagLine.trim().toLowerCase())}`;

    return this.get({
      routing: toRegionalRouting(region),
      method: 'account-by-riot-id',
      path,
      schema: riotAccountSchema,
      maxWaitMs,
      priority,
      failureMessage: 'Failed to fetch Riot account',
      notFoundMessage: 'Riot account not found',
    });
  }

  //Gets match IDs for the account with the given puuid, newest first.
  async getMatchIdsByPuuid(
    puuid: string,
    regionRouting: string,
    { start = 0, count = 20, startTime, endTime }: MatchIdsQuery = {},
    {
      maxWaitMs = BACKGROUND_MAX_WAIT_MS,
      priority = 'background',
    }: CallOptions = {},
  ): Promise<string[]> {
    const params = new URLSearchParams({
      start: String(start),
      count: String(count),
    });
    if (startTime !== undefined) params.set('startTime', String(startTime));
    if (endTime !== undefined) params.set('endTime', String(endTime));

    return this.get({
      routing: regionRouting,
      method: 'match-ids-by-puuid',
      path: `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?${params.toString()}`,
      schema: matchIdsSchema,
      maxWaitMs,
      priority,
      failureMessage: 'Failed to fetch match IDs',
    });
  }

  async getMatchById(
    matchId: string,
    regionRouting: string,
    {
      maxWaitMs = BACKGROUND_MAX_WAIT_MS,
      priority = 'background',
    }: CallOptions = {},
  ): Promise<RiotMatch> {
    return this.get({
      routing: regionRouting,
      method: 'match-by-id',
      path: `/lol/match/v5/matches/${encodeURIComponent(matchId)}`,
      schema: riotMatchSchema,
      maxWaitMs,
      priority,
      failureMessage: 'Failed to fetch match details',
    });
  }

  // Sends one GET through the rate limiter, retrying what's worth retrying,
  // and validates the response body. The API key and timeout come from the
  // HttpModule configuration (see RiotModule).
  private async get<T>(spec: RequestSpec<T>): Promise<T> {
    const { routing, method } = spec;
    const url = `https://${routing}.api.riotgames.com${spec.path}`;

    for (let attempt = 1; ; attempt++) {
      const finish = await this.limiter.acquire(routing, method, {
        maxWaitMs: spec.maxWaitMs,
        priority: spec.priority,
      });

      let response: AxiosResponse<unknown>;
      try {
        response = await firstValueFrom(this.http.get<unknown>(url));
      } catch (err) {
        finish();
        const error = err as AxiosError;
        this.learnLimits(routing, method, error.response);

        if (error.response?.status === 429) {
          const retryAfterMs = this.penalize(routing, method, error.response);
          // The next acquire() waits out the penalty, within maxWaitMs.
          if (attempt < MAX_ATTEMPTS) continue;
          throw new RiotRateLimitedError(retryAfterMs ?? 1_000);
        }

        if (isTransient(error) && attempt < MAX_ATTEMPTS) {
          const delay = BACKOFF_BASE_MS * 2 ** (attempt - 1);
          this.logger.warn(
            `${spec.failureMessage} (${error.response?.status ?? error.code ?? 'network error'}); retry ${attempt}/${MAX_ATTEMPTS - 1} in ${delay}ms`,
          );
          await this.clock.sleep(delay);
          continue;
        }

        this.throwMapped(error, spec);
      }
      finish();

      this.learnLimits(routing, method, response);

      const parsed = spec.schema.safeParse(response.data);
      if (!parsed.success) {
        this.logger.warn(
          `Unexpected ${method} response from Riot: ${z.prettifyError(parsed.error)}`,
        );
        throw new HttpException(
          'Unexpected response from the Riot API',
          HttpStatus.BAD_GATEWAY,
        );
      }
      return parsed.data;
    }
  }

  private learnLimits(
    routing: string,
    method: string,
    response: AxiosResponse | undefined,
  ) {
    if (!response) return;
    this.limiter.update(routing, method, {
      appLimit: header(response, 'x-app-rate-limit'),
      methodLimit: header(response, 'x-method-rate-limit'),
      appCount: header(response, 'x-app-rate-limit-count'),
      methodCount: header(response, 'x-method-rate-limit-count'),
    });
  }

  // Records a 429 with the limiter. Returns how long Riot asked us to wait.
  private penalize(
    routing: string,
    method: string,
    response: AxiosResponse,
  ): number | undefined {
    const retryAfterSec = Number(header(response, 'retry-after'));
    const retryAfterMs =
      Number.isFinite(retryAfterSec) && retryAfterSec >= 0
        ? retryAfterSec * 1000
        : undefined;
    this.limiter.penalize(
      routing,
      method,
      header(response, 'x-rate-limit-type'),
      retryAfterMs,
    );
    return retryAfterMs;
  }

  // Maps a final Riot failure to an HttpException.
  private throwMapped(error: AxiosError, spec: RequestSpec<unknown>): never {
    const status = error.response?.status;

    if (status === 404 && spec.notFoundMessage) {
      throw new HttpException(spec.notFoundMessage, HttpStatus.NOT_FOUND);
    }

    // 401 means Riot doesn't recognise the key at all, 403 that it's expired
    // or not allowed. Either way every request will fail until it's replaced.
    if (status === 401 || status === 403) {
      this.logger.error(`Riot rejected the API key (status=${status})`);
      throw new HttpException(
        'Invalid or expired Riot API key',
        HttpStatus.FORBIDDEN,
      );
    }

    if (isTimeout(error)) {
      this.logger.warn(`${spec.failureMessage} (timed out)`);
      throw new HttpException(
        `${spec.failureMessage}: Riot API timed out`,
        HttpStatus.GATEWAY_TIMEOUT,
      );
    }

    this.logger.warn(
      `${spec.failureMessage} (status=${status ?? error.code ?? 'unknown'})`,
    );
    throw new HttpException(spec.failureMessage, HttpStatus.BAD_GATEWAY);
  }
}
