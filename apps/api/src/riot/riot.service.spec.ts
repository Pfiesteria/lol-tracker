import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { RiotService, REGIONAL_ROUTES } from './riot.service';
import {
  RIOT_CLOCK,
  RiotRateLimitedError,
  RiotRateLimiter,
} from './rate-limiter';
import type { Clock } from './rate-limiter';

// Time only moves when someone sleeps, so retries and waits run instantly
// and can be asserted exactly.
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

const MATCH = {
  metadata: { matchId: 'NA1_1' },
  info: {
    gameStartTimestamp: 1_700_000_000_000,
    gameDuration: 1800,
    queueId: 420,
    gameVersion: '16.12.1.1',
    participants: [{ puuid: 'p1', championId: 1 }],
    // Unknown fields are kept, so the full payload can be stored.
    extra: 'kept',
  },
};

const ACCOUNT = { puuid: 'p', gameName: 'g', tagLine: 't' };

describe('RiotService', () => {
  let service: RiotService;
  let http: { get: jest.Mock };
  let clock: FakeClock;

  const ok = (data: unknown, headers: Record<string, string> = {}) =>
    of({ data, headers, status: 200 });

  const fail = (status: number, headers: Record<string, string> = {}) =>
    throwError(() => ({
      isAxiosError: true,
      response: { status, headers },
    }));

  const timeout = () =>
    throwError(() => ({ isAxiosError: true, code: 'ECONNABORTED' }));

  const urls = () => (http.get.mock.calls as string[][]).map((c) => c[0]);

  beforeEach(async () => {
    http = { get: jest.fn() };
    clock = new FakeClock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RiotService,
        { provide: HttpService, useValue: http },
        { provide: RIOT_CLOCK, useValue: clock },
        {
          provide: RiotRateLimiter,
          useFactory: () =>
            new RiotRateLimiter({
              initialAppLimits: [{ count: 100, windowMs: 1_000 }],
              clock,
            }),
        },
      ],
    }).compile();

    service = module.get<RiotService>(RiotService);
  });

  it('exposes the regional routes used by the DTO validator', () => {
    expect(REGIONAL_ROUTES).toEqual(['americas', 'europe', 'asia', 'sea']);
  });

  describe('requests', () => {
    it('uses the regional routing value as the account-v1 host', async () => {
      http.get.mockReturnValue(ok(ACCOUNT));

      await service.getAccountByRiotId('Name', 'NA1', 'europe');

      expect(urls()[0]).toContain('https://europe.api.riotgames.com');
    });

    it('falls back to americas for an unrecognized region', async () => {
      http.get.mockReturnValue(ok(ACCOUNT));

      await service.getAccountByRiotId('Name', 'NA1', 'nonsense');

      expect(urls()[0]).toContain('https://americas.api.riotgames.com');
    });

    it('requests match IDs with start and count, and no time bounds by default', async () => {
      http.get.mockReturnValue(ok([]));

      await service.getMatchIdsByPuuid('puuid', 'europe', {
        start: 10,
        count: 5,
      });

      expect(urls()[0]).toContain('https://europe.api.riotgames.com');
      expect(urls()[0]).toContain('start=10&count=5');
      expect(urls()[0]).not.toContain('startTime');
      expect(urls()[0]).not.toContain('endTime');
    });

    it('adds startTime and endTime to the match IDs query when given', async () => {
      http.get.mockReturnValue(ok([]));

      await service.getMatchIdsByPuuid('puuid', 'americas', {
        startTime: 1_600_000_000,
        endTime: 1_700_000_000,
      });

      expect(urls()[0]).toContain('startTime=1600000000');
      expect(urls()[0]).toContain('endTime=1700000000');
    });

    it('returns the validated match, keeping unknown fields', async () => {
      http.get.mockReturnValue(ok(MATCH));

      const match = await service.getMatchById('NA1_1', 'americas');

      expect(match).toEqual(MATCH);
    });
  });

  describe('response validation', () => {
    it('rejects a match without participants as a 502', async () => {
      http.get.mockReturnValue(
        ok({ ...MATCH, info: { ...MATCH.info, participants: [] } }),
      );

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });

    it('rejects a match without a start time as a 502', async () => {
      http.get.mockReturnValue(
        ok({
          ...MATCH,
          info: { ...MATCH.info, gameStartTimestamp: undefined },
        }),
      );

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });

    it('rejects a match ID list that is not an array of strings', async () => {
      http.get.mockReturnValue(ok({ ids: ['NA1_1'] }));

      await expect(
        service.getMatchIdsByPuuid('puuid', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });

    it('rejects an account without a puuid', async () => {
      http.get.mockReturnValue(ok({ gameName: 'g', tagLine: 't' }));

      await expect(
        service.getAccountByRiotId('Name', 'NA1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });
  });

  describe('error mapping', () => {
    it('maps a 404 to NotFound for account lookups, without retrying', async () => {
      http.get.mockReturnValue(fail(404));

      await expect(
        service.getAccountByRiotId('Name', 'NA1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
      expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('maps a 404 on match details to a 502', async () => {
      http.get.mockReturnValue(fail(404));

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });

    it.each([401, 403])(
      'maps a %i to Forbidden (bad API key), without retrying',
      async (status) => {
        http.get.mockReturnValue(fail(status));

        await expect(
          service.getMatchById('NA1_1', 'americas'),
        ).rejects.toMatchObject({
          status: HttpStatus.FORBIDDEN,
          message: 'Invalid or expired Riot API key',
        });
        expect(http.get).toHaveBeenCalledTimes(1);
      },
    );

    it('throws HttpException instances, not raw axios errors', async () => {
      http.get.mockReturnValue(fail(400));

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toBeInstanceOf(HttpException);
    });
  });

  describe('retries', () => {
    it('retries a 5xx with backoff and returns the eventual success', async () => {
      http.get
        .mockReturnValueOnce(fail(503))
        .mockReturnValueOnce(fail(500))
        .mockReturnValueOnce(ok(MATCH));

      await expect(service.getMatchById('NA1_1', 'americas')).resolves.toEqual(
        MATCH,
      );
      expect(http.get).toHaveBeenCalledTimes(3);
      expect(clock.sleeps).toEqual([500, 1_000]);
    });

    it('gives up after three 5xx responses with a 502', async () => {
      http.get.mockReturnValue(fail(500));

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('retries a timeout, then maps repeated timeouts to a 504', async () => {
      http.get.mockReturnValue(timeout());

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.GATEWAY_TIMEOUT });
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it("waits out a 429's Retry-After and then succeeds", async () => {
      http.get
        .mockReturnValueOnce(
          fail(429, { 'retry-after': '7', 'x-rate-limit-type': 'application' }),
        )
        .mockReturnValueOnce(ok(['NA1_1']));

      await expect(
        service.getMatchIdsByPuuid('puuid', 'americas'),
      ).resolves.toEqual(['NA1_1']);
      expect(clock.sleeps).toEqual([7_000]);
    });

    it('throws a 429 after three rate-limited attempts', async () => {
      http.get.mockReturnValue(fail(429, { 'retry-after': '1' }));

      const attempt = service.getMatchIdsByPuuid('puuid', 'americas');

      await expect(attempt).rejects.toBeInstanceOf(RiotRateLimitedError);
      await expect(attempt).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('gives up on an account lookup rather than wait long for a slot', async () => {
      // Riot asks for a minute's pause; a user waiting on a lookup can't.
      http.get.mockReturnValue(fail(429, { 'retry-after': '60' }));

      await expect(
        service.getAccountByRiotId('Name', 'NA1', 'americas'),
      ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
      expect(http.get).toHaveBeenCalledTimes(1);
      expect(clock.sleeps).toEqual([]);
    });
  });

  describe('rate limiting', () => {
    it("adopts the application limit from Riot's response headers", async () => {
      http.get.mockReturnValue(ok([], { 'x-app-rate-limit': '1:10' }));

      await service.getMatchIdsByPuuid('puuid', 'americas');
      expect(clock.sleeps).toEqual([]);

      // Only one request per 10s is now allowed on americas.
      await service.getMatchIdsByPuuid('puuid', 'americas');
      expect(clock.sleeps).toHaveLength(1);
      expect(clock.sleeps[0]).toBeGreaterThanOrEqual(10_000);
    });

    it("adopts Riot's count of requests already made", async () => {
      // Riot has counted 10 of 10 in the 10s window; this process sent one.
      http.get.mockReturnValue(
        ok([], {
          'x-app-rate-limit': '20:1,10:10',
          'x-app-rate-limit-count': '1:1,10:10',
        }),
      );

      await service.getMatchIdsByPuuid('puuid', 'americas');
      await service.getMatchIdsByPuuid('puuid', 'americas');

      expect(clock.sleeps).toHaveLength(1);
      expect(clock.sleeps[0]).toBeGreaterThan(8_000);
    });

    it('fetches matches as background calls, leaving part of the limit free', async () => {
      http.get
        .mockReturnValueOnce(ok([], { 'x-app-rate-limit': '5:10' }))
        .mockReturnValue(ok([]));

      // Background calls may use 4 of the 5; the fifth waits.
      for (let i = 0; i < 4; i++) {
        await service.getMatchIdsByPuuid('puuid', 'americas');
      }
      expect(clock.sleeps).toEqual([]);

      await service.getMatchIdsByPuuid('puuid', 'americas');
      expect(clock.sleeps).toHaveLength(1);
    });

    it('looks accounts up as interactive calls, which may use the whole limit', async () => {
      http.get
        .mockReturnValueOnce(ok(ACCOUNT, { 'x-app-rate-limit': '5:10' }))
        .mockReturnValueOnce(ok([]))
        .mockReturnValueOnce(ok([]))
        .mockReturnValueOnce(ok([]))
        .mockReturnValueOnce(ok(ACCOUNT));

      await service.getAccountByRiotId('Name', 'NA1', 'americas');
      for (let i = 0; i < 3; i++) {
        await service.getMatchIdsByPuuid('puuid', 'americas');
      }
      // Four sent: a background call would wait here, a lookup doesn't.
      await service.getAccountByRiotId('Name', 'NA1', 'americas');

      expect(clock.sleeps).toEqual([]);
    });

    it('dates each request by when Riot answered it', async () => {
      // Each request takes Riot 2s to answer.
      http.get.mockImplementation(() => {
        clock.t += 2_000;
        return ok([], { 'x-app-rate-limit': '1:10' });
      });

      await service.getMatchIdsByPuuid('puuid', 'americas');
      await service.getMatchIdsByPuuid('puuid', 'americas');

      // 10s window + 0.5s margin, counted from the first answer (t=2s).
      expect(clock.sleeps).toEqual([10_500]);
    });

    it('learns limits from error responses too', async () => {
      http.get
        .mockReturnValueOnce(fail(404, { 'x-method-rate-limit': '1:10' }))
        .mockReturnValueOnce(ok(MATCH));

      await expect(
        service.getMatchById('NA1_1', 'americas'),
      ).rejects.toBeInstanceOf(HttpException);
      await service.getMatchById('NA1_2', 'americas');

      expect(clock.sleeps).toHaveLength(1);
      expect(clock.sleeps[0]).toBeGreaterThanOrEqual(10_000);
    });
  });
});
