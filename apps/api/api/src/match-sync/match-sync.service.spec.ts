import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchIngestStatus } from '@repo/db';
import { MatchSyncService, SyncTarget } from './match-sync.service';
import { PARSER_VERSION } from './match-parser';
import {
  riotMatch,
  riotPlayer,
  summonersRiftGame,
} from './riot-match.fixtures';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';

type WriteMocks = {
  match: { upsert: jest.Mock };
  matchParticipant: { deleteMany: jest.Mock; createMany: jest.Mock };
};

describe('MatchSyncService', () => {
  let service: MatchSyncService;
  let prisma: {
    match: {
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      createMany: jest.Mock;
    };
    matchParticipant: { deleteMany: jest.Mock };
    $transaction: jest.Mock;
  };
  // What the write transaction sees, kept apart from `prisma` so tests can
  // tell writes inside the transaction from writes outside it.
  let tx: WriteMocks;
  let riot: { getMatchIdsByPuuid: jest.Mock; getMatchById: jest.Mock };
  let config: { get: jest.Mock };

  const account: SyncTarget = {
    id: 'acc1',
    puuid: 'puuid-1',
    region: 'europe',
  };

  const matchData = summonersRiftGame();

  const rateLimited = () =>
    new HttpException(
      'Riot API rate limit exceeded',
      HttpStatus.TOO_MANY_REQUESTS,
    );

  const firstArg = (mock: jest.Mock, call = 0) =>
    (mock.mock.calls as unknown[][])[call][0];

  beforeEach(async () => {
    tx = {
      match: { upsert: jest.fn().mockResolvedValue({}) },
      matchParticipant: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 10 }),
      },
    };
    prisma = {
      match: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      matchParticipant: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      // An interactive transaction runs its callback against `tx`; a batch
      // runs the queries it was given.
      $transaction: jest.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: WriteMocks) => unknown)(tx)
          : Promise.all(arg as unknown[]),
      ),
    };
    riot = {
      getMatchIdsByPuuid: jest.fn().mockResolvedValue(['EUW1_1']),
      getMatchById: jest.fn().mockResolvedValue(matchData),
    };
    config = { get: jest.fn().mockReturnValue('americas') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchSyncService,
        { provide: PrismaService, useValue: prisma },
        { provide: RiotService, useValue: riot },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get<MatchSyncService>(MatchSyncService);
  });

  describe('routing', () => {
    it("uses the account's own region rather than the configured default", async () => {
      await service.syncRecentMatches(account);

      expect(riot.getMatchIdsByPuuid).toHaveBeenCalledWith(
        'puuid-1',
        'europe',
        {
          start: 0,
          count: 10,
          startTime: undefined,
          endTime: undefined,
        },
      );
      expect(riot.getMatchById).toHaveBeenCalledWith('EUW1_1', 'europe');
    });

    it('falls back to RIOT_REGION_ROUTING for a legacy, non-routing region', async () => {
      await service.syncRecentMatches({ ...account, region: 'na1' });

      expect((riot.getMatchIdsByPuuid.mock.calls as unknown[][])[0][1]).toBe(
        'americas',
      );
    });

    it('passes count, start and the time window through to Riot', async () => {
      await service.syncRecentMatches(account, {
        count: 20,
        start: 5,
        startTime: 1_600_000_000,
        endTime: 1_700_000_000,
      });

      expect((riot.getMatchIdsByPuuid.mock.calls as unknown[][])[0][2]).toEqual(
        {
          start: 5,
          count: 20,
          startTime: 1_600_000_000,
          endTime: 1_700_000_000,
        },
      );
    });
  });

  describe('ingesting new matches', () => {
    it('counts a brand-new match as created and stores its columns', async () => {
      const result = await service.syncRecentMatches(account);

      expect(result).toEqual({
        puuid: 'puuid-1',
        matchCountFetched: 1,
        createdMatches: 1,
        updatedMatches: 0,
        skippedMatches: 0,
        failedMatches: 0,
      });
      const upsert = firstArg(tx.match.upsert) as {
        create: Record<string, unknown>;
      };
      expect(upsert.create).toMatchObject({
        id: 'EUW1_1',
        queueId: 420,
        gameStartAt: new Date(1_700_000_000_000),
        durationSec: 1800,
        patch: '16.12',
        platformId: 'NA1',
        gameMode: 'CLASSIC',
        mapId: 11,
        raw: matchData,
        parseVersion: PARSER_VERSION,
        status: MatchIngestStatus.INGESTED,
        lastError: null,
      });
    });

    it('stores every player, tracked or not, replacing earlier rows', async () => {
      await service.syncRecentMatches(account);

      expect(tx.matchParticipant.deleteMany).toHaveBeenCalledWith({
        where: { matchId: 'EUW1_1' },
      });
      const { data } = firstArg(tx.matchParticipant.createMany) as {
        data: { matchId: string; puuid: string }[];
      };
      expect(data).toHaveLength(10);
      expect(data.every((row) => row.matchId === 'EUW1_1')).toBe(true);
      expect(data[9].puuid).toBe('puuid-10');
      // Old rows go before new ones arrive.
      expect(
        tx.matchParticipant.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        tx.matchParticipant.createMany.mock.invocationCallOrder[0],
      );
    });

    it('writes the match and its players in one transaction', async () => {
      await service.syncRecentMatches(account);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.match.upsert).toHaveBeenCalledTimes(1);
      expect(tx.matchParticipant.createMany).toHaveBeenCalledTimes(1);
    });

    it('counts a previously FAILED match as updated when it now succeeds', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'EUW1_1', status: MatchIngestStatus.FAILED },
      ]);

      const result = await service.syncRecentMatches(account);

      expect(riot.getMatchById).toHaveBeenCalledTimes(1);
      expect(result.updatedMatches).toBe(1);
      expect(result.createdMatches).toBe(0);
    });

    it('returns early without touching the database when Riot has no matches', async () => {
      riot.getMatchIdsByPuuid.mockResolvedValue([]);

      const result = await service.syncRecentMatches(account);

      expect(result.matchCountFetched).toBe(0);
      expect(prisma.match.findMany).not.toHaveBeenCalled();
    });
  });

  describe('matches already ingested', () => {
    it('skips them without downloading them, whoever synced them', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'EUW1_1', status: MatchIngestStatus.INGESTED },
      ]);

      const result = await service.syncRecentMatches(account);

      expect(riot.getMatchById).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(result.skippedMatches).toBe(1);
      // One lookup by ID, with nothing about the account.
      expect(firstArg(prisma.match.findMany)).toEqual({
        where: { id: { in: ['EUW1_1'] } },
        select: { id: true, status: true },
      });
    });
  });

  describe('failures', () => {
    it('marks a match FAILED and continues when the Riot fetch throws', async () => {
      riot.getMatchIdsByPuuid.mockResolvedValue(['EUW1_1', 'EUW1_2']);
      riot.getMatchById
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce(matchData);

      const result = await service.syncRecentMatches(account);

      expect(result.failedMatches).toBe(1);
      expect(result.createdMatches).toBe(1);
      expect(prisma.match.createMany).toHaveBeenCalledWith({
        data: [
          {
            id: 'EUW1_1',
            status: MatchIngestStatus.FAILED,
            lastError: 'boom',
            ingestAttempts: 1,
          },
        ],
        skipDuplicates: true,
      });
    });

    it('treats a payload Riot sent in an unexpected shape as a failed match', async () => {
      riot.getMatchById.mockRejectedValue(
        new HttpException(
          'Unexpected response from the Riot API',
          HttpStatus.BAD_GATEWAY,
        ),
      );

      const result = await service.syncRecentMatches(account);

      expect(result.failedMatches).toBe(1);
      expect(tx.match.upsert).not.toHaveBeenCalled();
    });

    it('counts the attempt and never downgrades an INGESTED match', async () => {
      riot.getMatchById.mockRejectedValue(new Error('boom'));

      await service.syncRecentMatches(account);

      expect(prisma.match.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'EUW1_1',
          status: { not: MatchIngestStatus.INGESTED },
        },
        data: {
          status: MatchIngestStatus.FAILED,
          lastError: 'boom',
          ingestAttempts: { increment: 1 },
        },
      });
      // The fallback insert ignores a row that already exists.
      const createArgs = firstArg(prisma.match.createMany) as {
        skipDuplicates: boolean;
      };
      expect(createArgs.skipDuplicates).toBe(true);
    });

    it('updates an existing non-ingested row instead of inserting', async () => {
      riot.getMatchById.mockRejectedValue(new Error('boom'));
      prisma.match.updateMany.mockResolvedValue({ count: 1 });

      await service.syncRecentMatches(account);

      expect(prisma.match.createMany).not.toHaveBeenCalled();
    });

    it('records a match whose player lacks core stats as FAILED', async () => {
      riot.getMatchById.mockResolvedValue(
        riotMatch([riotPlayer(1), riotPlayer(2, { kills: undefined })]),
      );

      const result = await service.syncRecentMatches(account);

      expect(result.failedMatches).toBe(1);
      expect(result.createdMatches).toBe(0);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.match.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lastError: 'Player 2 is missing kills',
          }) as unknown,
        }),
      );
    });

    it('stops at a rate limit without marking anything FAILED', async () => {
      riot.getMatchIdsByPuuid.mockResolvedValue(['EUW1_1', 'EUW1_2']);
      riot.getMatchById.mockRejectedValue(rateLimited());

      await expect(service.syncRecentMatches(account)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });

      expect(riot.getMatchById).toHaveBeenCalledTimes(1);
      expect(prisma.match.updateMany).not.toHaveBeenCalled();
      expect(prisma.match.createMany).not.toHaveBeenCalled();
    });

    it('stops at an invalid API key (403) as well', async () => {
      riot.getMatchIdsByPuuid.mockResolvedValue(['EUW1_1', 'EUW1_2']);
      riot.getMatchById.mockRejectedValue(
        new HttpException(
          'Invalid or expired Riot API key',
          HttpStatus.FORBIDDEN,
        ),
      );

      await expect(service.syncRecentMatches(account)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
      });
      expect(riot.getMatchById).toHaveBeenCalledTimes(1);
    });
  });

  describe('retryFailedMatches', () => {
    const options = { limit: 20, maxAttempts: 5, minAgeMs: 15 * 60_000 };

    it('picks FAILED matches under the attempt cap, oldest attempt first', async () => {
      await service.retryFailedMatches(options);

      const query = firstArg(prisma.match.findMany) as {
        where: {
          status: string;
          ingestAttempts: { lt: number };
          updatedAt: { lt: Date };
        };
        orderBy: unknown;
        take: number;
      };
      expect(query.where.status).toBe(MatchIngestStatus.FAILED);
      expect(query.where.ingestAttempts).toEqual({ lt: 5 });
      expect(
        Date.now() - query.where.updatedAt.lt.getTime(),
      ).toBeGreaterThanOrEqual(15 * 60_000);
      expect(query.orderBy).toEqual({ updatedAt: 'asc' });
      expect(query.take).toBe(20);
    });

    it("routes each match by its ID's platform and counts recoveries", async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'KR_1' },
        { id: 'NA1_2' },
      ]);
      riot.getMatchById
        .mockResolvedValueOnce(matchData)
        .mockRejectedValueOnce(new Error('still broken'));

      const result = await service.retryFailedMatches(options);

      expect(riot.getMatchById).toHaveBeenNthCalledWith(1, 'KR_1', 'asia');
      expect(riot.getMatchById).toHaveBeenNthCalledWith(2, 'NA1_2', 'americas');
      expect(result).toEqual({ retried: 2, recovered: 1 });
    });

    it('records an attempt without calling Riot for an unknown platform', async () => {
      prisma.match.findMany.mockResolvedValue([{ id: 'XX9_1' }]);
      prisma.match.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.retryFailedMatches(options);

      expect(riot.getMatchById).not.toHaveBeenCalled();
      expect(prisma.match.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ingestAttempts: { increment: 1 },
          }) as unknown,
        }),
      );
      expect(result).toEqual({ retried: 1, recovered: 0 });
    });

    it('stops at a rate limit so the job can be retried later', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'NA1_1' },
        { id: 'NA1_2' },
      ]);
      riot.getMatchById.mockRejectedValue(rateLimited());

      await expect(service.retryFailedMatches(options)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(riot.getMatchById).toHaveBeenCalledTimes(1);
    });
  });

  describe('reparseOutdated', () => {
    it('picks ingested matches stored by an older parser', async () => {
      await service.reparseOutdated(100);

      expect(firstArg(prisma.match.findMany)).toEqual({
        where: {
          status: MatchIngestStatus.INGESTED,
          parseVersion: { lt: PARSER_VERSION },
        },
        select: { id: true, raw: true },
        orderBy: { id: 'asc' },
        take: 100,
      });
    });

    it('rebuilds them from the stored payload without calling Riot', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'NA1_1', raw: matchData },
      ]);

      const result = await service.reparseOutdated(100);

      expect(result).toEqual({ reparsed: 1, failed: 0 });
      expect(riot.getMatchById).not.toHaveBeenCalled();
      const upsert = firstArg(tx.match.upsert) as {
        update: { parseVersion: number; raw: unknown };
      };
      expect(upsert.update.parseVersion).toBe(PARSER_VERSION);
      expect(upsert.update.raw).toEqual(matchData);
      const { data } = firstArg(tx.matchParticipant.createMany) as {
        data: unknown[];
      };
      expect(data).toHaveLength(10);
    });

    it.each([
      ['not a match at all', { info: {} }],
      [
        'a match with an unusable player',
        riotMatch([riotPlayer(1, { teamId: undefined })]),
      ],
    ])(
      'marks a stored payload that is %s FAILED, removing its players',
      async (_label, raw) => {
        prisma.match.findMany.mockResolvedValue([{ id: 'NA1_1', raw }]);

        const result = await service.reparseOutdated(100);

        expect(result).toEqual({ reparsed: 0, failed: 1 });
        expect(riot.getMatchById).not.toHaveBeenCalled();
        expect(tx.match.upsert).not.toHaveBeenCalled();
        expect(prisma.matchParticipant.deleteMany).toHaveBeenCalledWith({
          where: { matchId: 'NA1_1' },
        });
        const update = firstArg(prisma.match.update) as {
          where: { id: string };
          data: { status: string; lastError: string };
        };
        expect(update.where.id).toBe('NA1_1');
        expect(update.data.status).toBe(MatchIngestStatus.FAILED);
        expect(update.data.lastError).toMatch(/stored payload/);
      },
    );
  });
});
