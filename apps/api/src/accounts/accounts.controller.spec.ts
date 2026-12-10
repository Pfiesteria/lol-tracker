import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, NotFoundException } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { createValidationPipe } from '../validation';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { StatsService } from '../stats/stats.service';
import { MatchesService } from '../matches/matches.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import { RetryAfterFilter } from '../common/retryable-http.exception';

// The controller with its real services, over a mocked database, Riot and
// job queue. The services' own specs cover their logic; this covers the
// routes: parameters, defaults, status codes, validation and throttling.
describe('AccountsController', () => {
  let controller: AccountsController;
  let prisma: {
    riotAccount: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      upsert: jest.Mock;
    };
    matchParticipant: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
    };
  };
  let syncJobs: {
    requestSync: jest.Mock;
    enqueueBackfill: jest.Mock;
    activeSyncJobId: jest.Mock;
    getStatus: jest.Mock;
  };
  let riot: { getAccountByRiotId: jest.Mock };

  const providers = () => [
    AccountsService,
    StatsService,
    MatchesService,
    { provide: PrismaService, useValue: prisma },
    { provide: RiotService, useValue: riot },
    { provide: SyncJobsService, useValue: syncJobs },
  ];

  // The sync was refused: the account synced 30s ago.
  const cooldown = {
    jobId: null,
    sinceLastSyncMs: 30_000,
    retryAfterMs: 90_000,
  };

  beforeEach(async () => {
    prisma = {
      riotAccount: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'acc1', puuid: 'p', lastSyncedAt: null }),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
      },
      matchParticipant: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    };
    syncJobs = {
      requestSync: jest.fn().mockResolvedValue({ jobId: '5' }),
      enqueueBackfill: jest.fn().mockResolvedValue('6'),
      activeSyncJobId: jest.fn().mockResolvedValue(null),
      getStatus: jest.fn(),
    };
    riot = { getAccountByRiotId: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: providers(),
    }).compile();

    controller = module.get<AccountsController>(AccountsController);
  });

  describe.each([
    ['getStats', (c: AccountsController) => c.getStats('missing')],
    [
      'getChampionStats',
      (c: AccountsController) => c.getChampionStats('missing'),
    ],
    [
      'getRecentMatches',
      (c: AccountsController) => c.getRecentMatches('missing', {}),
    ],
    [
      'loadMoreMatches',
      (c: AccountsController) => c.loadMoreMatches('missing', {}),
    ],
  ])('%s', (_name, call) => {
    it('is not found for a missing account', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(call(controller)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.matchParticipant.groupBy).not.toHaveBeenCalled();
      expect(prisma.matchParticipant.findMany).not.toHaveBeenCalled();
      expect(syncJobs.enqueueBackfill).not.toHaveBeenCalled();
    });
  });

  it("computes stats over the account's games by puuid", async () => {
    await controller.getStats('acc1');
    await controller.getChampionStats('acc1');

    for (const [query] of prisma.matchParticipant.groupBy.mock
      .calls as unknown[][]) {
      expect((query as { where: unknown }).where).toEqual({ puuid: 'p' });
    }
    expect(prisma.matchParticipant.groupBy).toHaveBeenCalledTimes(2);
  });

  it("returns the status of one of the account's jobs", async () => {
    const status = {
      jobId: '5',
      kind: 'sync',
      state: 'running',
      result: null,
      error: null,
    };
    syncJobs.getStatus.mockResolvedValue(status);

    await expect(controller.getJob('acc1', '5')).resolves.toBe(status);
    expect(syncJobs.getStatus).toHaveBeenCalledWith('acc1', '5');
  });

  it('queues the newest page with the default size when given nothing', async () => {
    await expect(controller.loadMoreMatches('acc1', {})).resolves.toEqual({
      jobId: '6',
    });
    expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith('acc1', 10, null);
  });

  // Goes through HTTP with the app's validation pipe, throttling and
  // Retry-After filter, which the direct controller calls above bypass.
  describe('over HTTP', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
        controllers: [AccountsController],
        providers: [
          ...providers(),
          { provide: APP_GUARD, useClass: ThrottlerGuard },
          { provide: APP_FILTER, useClass: RetryAfterFilter },
        ],
      }).compile();

      app = module.createNestApplication();
      app.useGlobalPipes(createValidationPipe());
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it('converts query strings to numbers and dates', async () => {
      await request(app.getHttpServer())
        .get(
          '/accounts/acc1/matches?limit=5&offset=2&before=2026-01-01T00:00:00Z',
        )
        .expect(200);

      const args = (
        prisma.matchParticipant.findMany.mock.calls as unknown[][]
      )[0][0] as { take: unknown; skip: unknown; where: unknown };
      expect(args.take).toBe(5);
      expect(args.skip).toBe(2);
      expect(args.where).toEqual({
        puuid: 'p',
        gameStartAt: { lt: new Date('2026-01-01T00:00:00Z') },
      });
    });

    it('uses the default page size when limit is omitted', async () => {
      await request(app.getHttpServer())
        .get('/accounts/acc1/matches')
        .expect(200);

      const args = (
        prisma.matchParticipant.findMany.mock.calls as unknown[][]
      )[0][0] as { take: unknown };
      expect(args.take).toBe(10);
    });

    it.each([
      ['a limit above the maximum', 'limit=51'],
      ['a limit of zero', 'limit=0'],
      ['a non-numeric limit', 'limit=ten'],
      ['a negative offset', 'offset=-1'],
      ['a malformed before cursor', 'before=yesterday'],
      ['an unknown query param', 'page=2'],
    ])('rejects %s with 400', async (_label, query) => {
      await request(app.getHttpServer())
        .get(`/accounts/acc1/matches?${query}`)
        .expect(400);
    });

    it('looks an account up by Riot ID rather than as an account ID', async () => {
      const row = {
        id: 'acc1',
        puuid: 'p',
        gameName: 'Some Name',
        tagLine: 'NA1',
        region: 'americas',
        platform: 'NA1',
        lastSyncedAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      };
      prisma.riotAccount.findFirst.mockResolvedValue(row);

      const res = await request(app.getHttpServer())
        .get('/accounts/lookup')
        .query({ gameName: 'some name', tagLine: 'na1' })
        .expect(200);

      expect((res.body as { id: string }).id).toBe('acc1');
      expect(prisma.riotAccount.findUnique).not.toHaveBeenCalled();
    });

    describe('overview', () => {
      const accountRow = (id: string) => ({
        id,
        puuid: `puuid-${id}`,
        gameName: `Name ${id}`,
        tagLine: 'NA1',
        region: 'americas',
        platform: 'NA1',
        lastSyncedAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      });

      it('returns the players in the order asked, leaving out unknown IDs', async () => {
        prisma.riotAccount.findMany.mockResolvedValue([
          accountRow('a1'),
          accountRow('a2'),
        ]);
        prisma.matchParticipant.groupBy.mockResolvedValue([
          { puuid: 'puuid-a2', win: true, _count: { _all: 3 } },
          { puuid: 'puuid-a2', win: false, _count: { _all: 1 } },
        ]);
        // a2 has an icon; neither has a last game to show.
        prisma.matchParticipant.findFirst.mockImplementation(
          (query: { where: { puuid: string }; select: object }) =>
            Promise.resolve(
              'profileIconId' in query.select &&
                query.where.puuid === 'puuid-a2'
                ? { profileIconId: 7 }
                : null,
            ),
        );

        const res = await request(app.getHttpServer())
          .get('/accounts/overview?ids=a2,missing,a1,a2')
          .expect(200);

        const body = res.body as {
          players: {
            account: { id: string; profileIconId: number | null };
            totalGames: number;
            winRatePercent: number;
            lastGame: unknown;
          }[];
          latestGames: unknown[];
        };
        expect(body.players.map((p) => p.account.id)).toEqual(['a2', 'a1']);
        expect(body.players.map((p) => p.account.profileIconId)).toEqual([
          7,
          null,
        ]);
        expect(body.players[0]).toMatchObject({
          totalGames: 4,
          winRatePercent: 75,
          lastGame: null,
        });
        expect(body.players[1]).toMatchObject({
          totalGames: 0,
          lastGame: null,
        });
        expect(body.latestGames).toEqual([]);
        // Repeated IDs are asked for once, and no account is read by ID.
        expect(prisma.riotAccount.findMany).toHaveBeenCalledWith({
          where: { id: { in: ['a2', 'missing', 'a1'] } },
        });
        expect(prisma.riotAccount.findUnique).not.toHaveBeenCalled();
      });

      it.each([
        ['no IDs', ''],
        ['an empty list', 'ids='],
        [
          'more than 20 IDs',
          `ids=${Array.from({ length: 21 }, (_, i) => `a${i}`).join(',')}`,
        ],
        ['a malformed ID', 'ids=a1,bad%20id'],
      ])('rejects %s with 400', async (_label, query) => {
        await request(app.getHttpServer())
          .get(`/accounts/overview?${query}`)
          .expect(400);
        expect(prisma.riotAccount.findMany).not.toHaveBeenCalled();
      });
    });

    it('answers 404 for a Riot ID nobody has tracked', async () => {
      await request(app.getHttpServer())
        .get('/accounts/lookup?gameName=Nobody&tagLine=NA1')
        .expect(404);
    });

    it.each([
      ['no tag line', 'gameName=Some%20Name'],
      ['a name that is too short', 'gameName=ab&tagLine=NA1'],
      ['a tag line that is too long', 'gameName=Some%20Name&tagLine=TOOLONG'],
    ])('rejects a lookup with %s', async (_label, query) => {
      await request(app.getHttpServer())
        .get(`/accounts/lookup?${query}`)
        .expect(400);
      expect(prisma.riotAccount.findFirst).not.toHaveBeenCalled();
    });

    it('rejects offset on load-more, which pages by cursor only', async () => {
      await request(app.getHttpServer())
        .post('/accounts/acc1/matches/load-more?offset=10')
        .expect(400);
      expect(syncJobs.enqueueBackfill).not.toHaveBeenCalled();
    });

    it('accepts a sync with 202 and its job ID', async () => {
      const res = await request(app.getHttpServer())
        .post('/accounts/acc1/sync')
        .expect(202);

      expect(res.body).toEqual({ jobId: '5' });
    });

    it('accepts load-more with 202 and its job ID', async () => {
      const res = await request(app.getHttpServer())
        .post(
          '/accounts/acc1/matches/load-more?limit=5&before=2026-01-01T00:00:00Z',
        )
        .expect(202);

      expect(res.body).toEqual({ jobId: '6' });
      expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith(
        'acc1',
        5,
        Math.floor(new Date('2026-01-01T00:00:00Z').getTime() / 1000),
      );
    });

    it('no longer serves per-match details, which come with the list', async () => {
      await request(app.getHttpServer())
        .get('/accounts/acc1/matches/NA1_1/details')
        .expect(404);
    });

    it('answers a sync during the cooldown with 429 and Retry-After', async () => {
      syncJobs.requestSync.mockResolvedValue(cooldown);

      const res = await request(app.getHttpServer())
        .post('/accounts/acc1/sync')
        .expect(429);

      expect(res.headers['retry-after']).toBe('90');
      expect((res.body as { message: string }).message).toBe(
        'Synced 30s ago; try again in 90s',
      );
    });

    it('limits routes that call Riot to 30 requests a minute', async () => {
      const server = app.getHttpServer();
      for (let i = 0; i < 30; i++) {
        await request(server).post('/accounts/acc1/sync').expect(202);
      }

      const res = await request(server).post('/accounts/acc1/sync').expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

      // Reads aren't held to the tighter limit.
      await request(server).get('/accounts/acc1/matches').expect(200);
    });
  });
});
