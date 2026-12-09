import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchIngestStatus } from '@repo/db';
import { MatchSyncService, SyncTarget } from './match-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';

describe('MatchSyncService', () => {
  let service: MatchSyncService;
  let prisma: {
    match: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      upsert: jest.Mock;
      updateMany: jest.Mock;
      createMany: jest.Mock;
    };
    riotAccount: { findMany: jest.Mock };
    matchParticipant: { upsert: jest.Mock };
    $transaction: jest.Mock;
  };
  let riot: { getMatchIdsByPuuid: jest.Mock; getMatchById: jest.Mock };
  let config: { get: jest.Mock };

  const account: SyncTarget = { id: 'acc1', puuid: 'puuid', region: 'europe' };

  const participant = {
    puuid: 'puuid',
    championId: 103,
    teamId: 100,
    win: true,
    kills: 5,
    deaths: 2,
    assists: 7,
    lane: 'MIDDLE',
    role: 'SOLO',
  };

  const matchData = {
    info: {
      gameStartTimestamp: 1_700_000_000_000,
      gameDuration: 1800,
      queueId: 420,
      gameVersion: '14.1.555.5000',
      participants: [participant, { ...participant, puuid: 'stranger' }],
    },
  };

  const rateLimited = () =>
    new HttpException(
      'Riot API rate limit exceeded',
      HttpStatus.TOO_MANY_REQUESTS,
    );

  const firstArg = (mock: jest.Mock, call = 0) =>
    (mock.mock.calls as unknown[][])[call][0];

  beforeEach(async () => {
    prisma = {
      match: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      riotAccount: {
        findMany: jest.fn().mockResolvedValue([{ id: 'acc1', puuid: 'puuid' }]),
      },
      matchParticipant: { upsert: jest.fn().mockResolvedValue({}) },
      // Interactive transactions run the callback against the same mock.
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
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

      expect(riot.getMatchIdsByPuuid).toHaveBeenCalledWith('puuid', 'europe', {
        start: 0,
        count: 10,
        startTime: undefined,
        endTime: undefined,
      });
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
    it('counts a brand-new match as created and stores parsed fields', async () => {
      const result = await service.syncRecentMatches(account);

      expect(result.createdMatches).toBe(1);
      expect(result.updatedMatches).toBe(0);
      expect(result.failedMatches).toBe(0);

      const upsert = firstArg(prisma.match.upsert) as {
        create: { gameStartAt: Date; patch: string; status: string };
      };
      expect(upsert.create.gameStartAt).toEqual(new Date(1_700_000_000_000));
      expect(upsert.create.patch).toBe('14.1');
      expect(upsert.create.status).toBe(MatchIngestStatus.INGESTED);
    });

    it('writes participant rows only for tracked accounts', async () => {
      const result = await service.syncRecentMatches(account);

      expect(prisma.matchParticipant.upsert).toHaveBeenCalledTimes(1);
      expect(result.participantsProcessed).toBe(1);
    });

    it('writes the match and its participants in one transaction', async () => {
      await service.syncRecentMatches(account);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('counts a previously FAILED match as updated when it now succeeds', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'EUW1_1', status: MatchIngestStatus.FAILED, participants: [] },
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
    it('skips them without downloading them again', async () => {
      prisma.match.findMany.mockResolvedValue([
        {
          id: 'EUW1_1',
          status: MatchIngestStatus.INGESTED,
          participants: [{ id: 'p1' }],
        },
      ]);

      const result = await service.syncRecentMatches(account);

      expect(riot.getMatchById).not.toHaveBeenCalled();
      expect(prisma.match.upsert).not.toHaveBeenCalled();
      expect(result.skippedMatches).toBe(1);
      expect(result.participantsProcessed).toBe(0);
    });

    it('credits the account from the stored payload when it has no row yet', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'EUW1_1', status: MatchIngestStatus.INGESTED, participants: [] },
      ]);
      prisma.match.findUnique.mockResolvedValue({ raw: matchData });

      const result = await service.syncRecentMatches(account);

      expect(riot.getMatchById).not.toHaveBeenCalled();
      expect(prisma.matchParticipant.upsert).toHaveBeenCalledTimes(1);
      expect(result.skippedMatches).toBe(1);
      expect(result.participantsProcessed).toBe(1);
    });

    it('credits nothing when the stored payload is unusable', async () => {
      prisma.match.findMany.mockResolvedValue([
        { id: 'EUW1_1', status: MatchIngestStatus.INGESTED, participants: [] },
      ]);
      prisma.match.findUnique.mockResolvedValue({ raw: { info: {} } });

      const result = await service.syncRecentMatches(account);

      expect(prisma.matchParticipant.upsert).not.toHaveBeenCalled();
      expect(result.participantsProcessed).toBe(0);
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
      expect(prisma.match.upsert).not.toHaveBeenCalled();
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

    it('rejects a tracked participant with missing stats', async () => {
      riot.getMatchById.mockResolvedValue({
        info: {
          ...matchData.info,
          participants: [{ puuid: 'puuid', championId: 103 }],
        },
      });

      const result = await service.syncRecentMatches(account);

      expect(result.failedMatches).toBe(1);
      expect(result.createdMatches).toBe(0);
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
});
