import { Test, TestingModule } from '@nestjs/testing';
import {
  HttpStatus,
  INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { createValidationPipe } from '../validation';
import { AccountsController } from './accounts.controller';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import {
  RetryableHttpException,
  RetryAfterFilter,
} from '../common/retryable-http.exception';

describe('AccountsController', () => {
  let controller: AccountsController;
  let prisma: {
    riotAccount: { findUnique: jest.Mock; upsert: jest.Mock };
    matchParticipant: { findMany: jest.Mock; count: jest.Mock };
    match: { findUnique: jest.Mock };
  };
  let syncJobs: {
    requestSync: jest.Mock;
    enqueueBackfill: jest.Mock;
    activeSyncJobId: jest.Mock;
    getStatus: jest.Mock;
  };
  let riot: { getAccountByRiotId: jest.Mock };

  const providers = () => [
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
      riotAccount: { findUnique: jest.fn(), upsert: jest.fn() },
      matchParticipant: { findMany: jest.fn(), count: jest.fn() },
      match: { findUnique: jest.fn() },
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

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getStats', () => {
    it('computes win rate and average KDA from participant rows', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue({ id: 'acc1' });
      prisma.matchParticipant.findMany.mockResolvedValue([
        { win: true, kills: 10, deaths: 5, assists: 5 },
        { win: false, kills: 0, deaths: 5, assists: 5 },
      ]);

      const result = await controller.getStats('acc1');

      expect(result.totalGames).toBe(2);
      expect(result.wins).toBe(1);
      expect(result.losses).toBe(1);
      expect(result.winRatePercent).toBe(50);
      expect(result.averages.kills).toBe(5);
      expect(result.averages.deaths).toBe(5);
      expect(result.averages.assists).toBe(5);
      // (avgKills + avgAssists) / avgDeaths = (5 + 5) / 5 = 2
      expect(result.averages.kda).toBe(2);
    });

    it('avoids divide-by-zero when there are no deaths', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue({ id: 'acc1' });
      prisma.matchParticipant.findMany.mockResolvedValue([
        { win: true, kills: 4, deaths: 0, assists: 6 },
      ]);

      const result = await controller.getStats('acc1');

      // With zero deaths, KDA falls back to kills + assists = 10
      expect(result.averages.kda).toBe(10);
    });

    it('throws NotFoundException for a missing account', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(controller.getStats('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('createAccount', () => {
    const lastSyncedAt = new Date('2026-12-01T00:00:00Z');
    const saved = {
      id: 'acc1',
      puuid: 'p',
      gameName: 'Name',
      tagLine: 'EUW',
      region: 'europe',
      lastSyncedAt,
    };
    const body = { gameName: 'Name', tagLine: 'EUW', region: 'europe' };

    beforeEach(() => {
      riot.getAccountByRiotId.mockResolvedValue({
        puuid: 'p',
        gameName: 'Name',
        tagLine: 'EUW',
      });
      prisma.riotAccount.upsert.mockResolvedValue(saved);
    });

    it('looks the Riot ID up in the requested region', async () => {
      await controller.createAccount(body);

      expect(riot.getAccountByRiotId).toHaveBeenCalledWith(
        'Name',
        'EUW',
        'europe',
      );
    });

    it('queues a sync of the saved account and returns its job ID', async () => {
      const result = await controller.createAccount(body);

      expect(syncJobs.requestSync).toHaveBeenCalledWith('acc1', lastSyncedAt);
      expect(result).toEqual({ ...saved, syncJobId: '5' });
    });

    it('returns no job when the account synced moments ago', async () => {
      syncJobs.requestSync.mockResolvedValue(cooldown);

      await expect(controller.createAccount(body)).resolves.toEqual({
        ...saved,
        syncJobId: null,
      });
    });

    it('still returns the account when the sync cannot be queued', async () => {
      syncJobs.requestSync.mockRejectedValue(new Error('Redis is down'));

      await expect(controller.createAccount(body)).resolves.toEqual({
        ...saved,
        syncJobId: null,
      });
    });
  });

  describe('syncAccount', () => {
    it('queues a sync and returns its job ID', async () => {
      const lastSyncedAt = new Date('2026-12-01T00:00:00Z');
      prisma.riotAccount.findUnique.mockResolvedValue({
        id: 'acc1',
        lastSyncedAt,
      });

      await expect(controller.syncAccount('acc1')).resolves.toEqual({
        jobId: '5',
      });
      expect(syncJobs.requestSync).toHaveBeenCalledWith('acc1', lastSyncedAt);
    });

    it('refuses with a retryable 429 during the cooldown', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue({
        id: 'acc1',
        lastSyncedAt: new Date(),
      });
      syncJobs.requestSync.mockResolvedValue(cooldown);

      const attempt = controller.syncAccount('acc1');

      await expect(attempt).rejects.toBeInstanceOf(RetryableHttpException);
      await expect(attempt).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Synced 30s ago; try again in 90s',
        retryAfterMs: 90_000,
      });
    });

    it('throws NotFoundException for a missing account', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(controller.syncAccount('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(syncJobs.requestSync).not.toHaveBeenCalled();
    });
  });

  describe('getAccount', () => {
    it('includes when it last synced and any sync in progress', async () => {
      const lastSyncedAt = new Date('2026-12-01T00:00:00Z');
      prisma.riotAccount.findUnique.mockResolvedValue({
        id: 'acc1',
        lastSyncedAt,
      });
      syncJobs.activeSyncJobId.mockResolvedValue('5');

      await expect(controller.getAccount('acc1')).resolves.toEqual({
        id: 'acc1',
        lastSyncedAt,
        activeSyncJobId: '5',
      });
    });
  });

  describe('getJob', () => {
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
  });

  describe('getRecentMatches', () => {
    it('filters by the before cursor when given', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue({ id: 'acc1' });
      prisma.matchParticipant.count.mockResolvedValue(0);
      prisma.matchParticipant.findMany.mockResolvedValue([]);

      await controller.getRecentMatches('acc1', {
        limit: 5,
        before: '2026-01-01T00:00:00.000Z',
      });

      const args = (
        prisma.matchParticipant.findMany.mock.calls as unknown[][]
      )[0][0] as {
        where: unknown;
        take: number;
        skip: number;
      };
      expect(args.where).toEqual({
        riotAccId: 'acc1',
        match: { gameStartAt: { lt: new Date('2026-01-01T00:00:00.000Z') } },
      });
      expect(args.take).toBe(5);
      expect(args.skip).toBe(0);
    });
  });

  describe('loadMoreMatches', () => {
    const before = '2026-01-01T00:00:00.000Z';

    beforeEach(() => {
      prisma.riotAccount.findUnique.mockResolvedValue({ id: 'acc1' });
    });

    it('queues a fetch of the page before the cursor', async () => {
      const result = await controller.loadMoreMatches('acc1', {
        limit: 20,
        before,
      });

      expect(result).toEqual({ jobId: '6' });
      expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith(
        'acc1',
        20,
        Math.floor(new Date(before).getTime() / 1000),
      );
    });

    it('fetches the newest page with the default size when given nothing', async () => {
      await controller.loadMoreMatches('acc1', {});

      expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith('acc1', 10, null);
    });

    it('throws NotFoundException for a missing account', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(
        controller.loadMoreMatches('missing', { before }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(syncJobs.enqueueBackfill).not.toHaveBeenCalled();
    });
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

      prisma.riotAccount.findUnique.mockResolvedValue({ id: 'acc1' });
      prisma.matchParticipant.count.mockResolvedValue(0);
      prisma.matchParticipant.findMany.mockResolvedValue([]);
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
        riotAccId: 'acc1',
        match: { gameStartAt: { lt: new Date('2026-01-01T00:00:00Z') } },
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
        .post('/accounts/acc1/matches/load-more?limit=5')
        .expect(202);

      expect(res.body).toEqual({ jobId: '6' });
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
