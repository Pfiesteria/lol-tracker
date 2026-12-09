import { Test, TestingModule } from '@nestjs/testing';
import {
  HttpException,
  HttpStatus,
  INestApplication,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { createValidationPipe } from '../validation';
import { ConfigService } from '@nestjs/config';
import { AccountsController } from './accounts.controller';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';
import { MatchSyncService } from '../match-sync/match-sync.service';

describe('AccountsController', () => {
  let controller: AccountsController;
  let prisma: {
    riotAccount: { findUnique: jest.Mock; upsert: jest.Mock };
    matchParticipant: { findMany: jest.Mock; count: jest.Mock };
    match: { findUnique: jest.Mock };
  };
  let config: { get: jest.Mock };
  let matchSync: { syncRecentMatches: jest.Mock };
  let riot: { getAccountByRiotId: jest.Mock };

  beforeEach(async () => {
    prisma = {
      riotAccount: { findUnique: jest.fn(), upsert: jest.fn() },
      matchParticipant: { findMany: jest.fn(), count: jest.fn() },
      match: { findUnique: jest.fn() },
    };
    config = { get: jest.fn() };
    matchSync = { syncRecentMatches: jest.fn() };
    riot = { getAccountByRiotId: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: config },
        { provide: RiotService, useValue: riot },
        { provide: MatchSyncService, useValue: matchSync },
      ],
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
    const saved = {
      id: 'acc1',
      puuid: 'p',
      gameName: 'Name',
      tagLine: 'EUW',
      region: 'europe',
    };

    beforeEach(() => {
      config.get.mockReturnValue('key');
      riot.getAccountByRiotId.mockResolvedValue({
        puuid: 'p',
        gameName: 'Name',
        tagLine: 'EUW',
      });
      prisma.riotAccount.upsert.mockResolvedValue(saved);
    });

    it('throws InternalServerErrorException when the API key is missing', async () => {
      config.get.mockReturnValue(undefined);

      await expect(
        controller.createAccount({
          gameName: 'Name',
          tagLine: 'NA1',
          region: 'americas',
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it('syncs the saved account, including its region', async () => {
      matchSync.syncRecentMatches.mockResolvedValue({});

      await controller.createAccount({
        gameName: 'Name',
        tagLine: 'EUW',
        region: 'europe',
      });

      expect(matchSync.syncRecentMatches).toHaveBeenCalledWith(saved, {
        count: 10,
      });
    });

    it('still returns the account when the initial sync fails', async () => {
      matchSync.syncRecentMatches.mockRejectedValue(
        new HttpException('rate limited', HttpStatus.TOO_MANY_REQUESTS),
      );

      await expect(
        controller.createAccount({
          gameName: 'Name',
          tagLine: 'EUW',
          region: 'europe',
        }),
      ).resolves.toBe(saved);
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
    const account = { id: 'acc1', puuid: 'p', region: 'europe' };

    beforeEach(() => {
      prisma.riotAccount.findUnique.mockResolvedValue(account);
      prisma.matchParticipant.count.mockResolvedValue(25);
      prisma.matchParticipant.findMany.mockResolvedValue([]);
    });

    it('asks Riot for matches before the cursor, then reads the database page', async () => {
      matchSync.syncRecentMatches.mockResolvedValue({ matchCountFetched: 10 });

      const result = await controller.loadMoreMatches('acc1', {
        limit: 10,
        before,
      });

      expect(matchSync.syncRecentMatches).toHaveBeenCalledWith(account, {
        count: 10,
        endTime: Math.floor(new Date(before).getTime() / 1000),
      });
      const args = (
        prisma.matchParticipant.findMany.mock.calls as unknown[][]
      )[0][0] as {
        where: unknown;
        skip: number;
      };
      expect(args.where).toEqual({
        riotAccId: 'acc1',
        match: { gameStartAt: { lt: new Date(before) } },
      });
      expect(args.skip).toBe(0);
      expect(result.total).toBe(25);
      expect(result.hasMore).toBe(true);
    });

    it('reports no more history when Riot returns a short page', async () => {
      matchSync.syncRecentMatches.mockResolvedValue({ matchCountFetched: 3 });

      const result = await controller.loadMoreMatches('acc1', {
        limit: 10,
        before,
      });

      expect(result.hasMore).toBe(false);
    });
  });
  // Goes through HTTP with the app's ValidationPipe, which the direct
  // controller calls above bypass.
  describe('query validation over HTTP', () => {
    let app: INestApplication<App>;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [AccountsController],
        providers: [
          { provide: PrismaService, useValue: prisma },
          { provide: ConfigService, useValue: config },
          { provide: RiotService, useValue: riot },
          { provide: MatchSyncService, useValue: matchSync },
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
      expect(matchSync.syncRecentMatches).not.toHaveBeenCalled();
    });
  });
});
