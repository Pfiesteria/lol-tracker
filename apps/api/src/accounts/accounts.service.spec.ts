import { Test, TestingModule } from '@nestjs/testing';
import { HttpStatus, NotFoundException } from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import { RetryableHttpException } from '../common/retryable-http.exception';

describe('AccountsService', () => {
  let service: AccountsService;
  let prisma: {
    riotAccount: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      upsert: jest.Mock;
    };
    matchParticipant: { findFirst: jest.Mock };
  };
  let syncJobs: {
    requestSync: jest.Mock;
    enqueueBackfill: jest.Mock;
    activeSyncJobId: jest.Mock;
  };
  let riot: { getAccountByRiotId: jest.Mock };

  const lastSyncedAt = new Date('2026-12-01T00:00:00Z');
  const row = {
    id: 'acc1',
    puuid: 'p',
    gameName: 'Name',
    tagLine: 'EUW',
    region: 'europe',
    platform: 'EUW1',
    lastSyncedAt,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-12-02T00:00:00Z'),
  };
  // The row as the API sends it, with the icon from the newest game.
  const account = {
    ...row,
    profileIconId: 4568,
    lastSyncedAt: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  };

  // The sync was refused: the account synced 30s ago.
  const cooldown = {
    jobId: null,
    sinceLastSyncMs: 30_000,
    retryAfterMs: 90_000,
  };

  beforeEach(async () => {
    prisma = {
      riotAccount: {
        findUnique: jest.fn().mockResolvedValue(row),
        findFirst: jest.fn().mockResolvedValue(row),
        upsert: jest.fn().mockResolvedValue(row),
      },
      matchParticipant: {
        findFirst: jest.fn().mockResolvedValue({ profileIconId: 4568 }),
      },
    };
    syncJobs = {
      requestSync: jest.fn().mockResolvedValue({ jobId: '5' }),
      enqueueBackfill: jest.fn().mockResolvedValue('6'),
      activeSyncJobId: jest.fn().mockResolvedValue(null),
    };
    riot = {
      getAccountByRiotId: jest
        .fn()
        .mockResolvedValue({ puuid: 'p', gameName: 'Name', tagLine: 'EUW' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RiotService, useValue: riot },
        { provide: SyncJobsService, useValue: syncJobs },
      ],
    }).compile();

    service = module.get(AccountsService);
  });

  describe('lookupAndTrack', () => {
    const body = { gameName: 'name', tagLine: 'euw', region: 'europe' };

    it('looks the Riot ID up in the requested region', async () => {
      await service.lookupAndTrack(body);

      expect(riot.getAccountByRiotId).toHaveBeenCalledWith(
        'name',
        'euw',
        'europe',
      );
    });

    it("saves the account under Riot's spelling of the name", async () => {
      await service.lookupAndTrack(body);

      expect(prisma.riotAccount.upsert).toHaveBeenCalledWith({
        where: { puuid: 'p' },
        create: {
          puuid: 'p',
          gameName: 'Name',
          tagLine: 'EUW',
          region: 'europe',
        },
        update: { gameName: 'Name', tagLine: 'EUW', region: 'europe' },
      });
    });

    it('queues a sync of the saved account and returns its job ID', async () => {
      const result = await service.lookupAndTrack(body);

      expect(syncJobs.requestSync).toHaveBeenCalledWith('acc1', lastSyncedAt);
      expect(result).toEqual({ ...account, syncJobId: '5' });
    });

    it('returns no job when the account synced moments ago', async () => {
      syncJobs.requestSync.mockResolvedValue(cooldown);

      await expect(service.lookupAndTrack(body)).resolves.toEqual({
        ...account,
        syncJobId: null,
      });
    });

    it('still returns the account when the sync cannot be queued', async () => {
      syncJobs.requestSync.mockRejectedValue(new Error('Redis is down'));

      await expect(service.lookupAndTrack(body)).resolves.toEqual({
        ...account,
        syncJobId: null,
      });
    });
  });

  describe('getAccount', () => {
    it('includes any sync in progress, with dates as ISO strings', async () => {
      syncJobs.activeSyncJobId.mockResolvedValue('5');

      await expect(service.getAccount('acc1')).resolves.toEqual({
        ...account,
        activeSyncJobId: '5',
      });
    });

    it("takes the icon from the player's newest game that has one", async () => {
      await service.getAccount('acc1');

      expect(prisma.matchParticipant.findFirst).toHaveBeenCalledWith({
        where: { puuid: 'p', profileIconId: { not: null } },
        orderBy: [{ gameStartAt: 'desc' }, { matchId: 'desc' }],
        select: { profileIconId: true },
      });
    });

    it('has no icon before the first stored game', async () => {
      prisma.matchParticipant.findFirst.mockResolvedValue(null);

      const result = await service.getAccount('acc1');
      expect(result.profileIconId).toBeNull();
    });

    it('sends a null lastSyncedAt for an account never synced', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue({
        ...row,
        lastSyncedAt: null,
      });

      const result = await service.getAccount('acc1');
      expect(result.lastSyncedAt).toBeNull();
    });

    it('is not found for a missing account', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(service.getAccount('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('findByRiotId', () => {
    it('matches the Riot ID without regard to case, newest row first', async () => {
      await service.findByRiotId('name', 'euw');

      expect(prisma.riotAccount.findFirst).toHaveBeenCalledWith({
        where: {
          gameName: { equals: 'name', mode: 'insensitive' },
          tagLine: { equals: 'euw', mode: 'insensitive' },
        },
        orderBy: { updatedAt: 'desc' },
      });
    });

    it('returns the account with any sync in progress', async () => {
      syncJobs.activeSyncJobId.mockResolvedValue('5');

      await expect(service.findByRiotId('Name', 'EUW')).resolves.toEqual({
        ...account,
        activeSyncJobId: '5',
      });
      expect(syncJobs.activeSyncJobId).toHaveBeenCalledWith('acc1');
    });

    it('is not found when nobody has tracked the Riot ID', async () => {
      prisma.riotAccount.findFirst.mockResolvedValue(null);

      await expect(
        service.findByRiotId('Nobody', 'NA1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('requestSync', () => {
    it('queues a sync and returns its job ID', async () => {
      await expect(service.requestSync('acc1')).resolves.toEqual({
        jobId: '5',
      });
      expect(syncJobs.requestSync).toHaveBeenCalledWith('acc1', lastSyncedAt);
    });

    it('refuses with a retryable 429 during the cooldown', async () => {
      syncJobs.requestSync.mockResolvedValue(cooldown);

      const attempt = service.requestSync('acc1');

      await expect(attempt).rejects.toBeInstanceOf(RetryableHttpException);
      await expect(attempt).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Synced 30s ago; try again in 90s',
        retryAfterMs: 90_000,
      });
    });

    it('is not found for a missing account, and queues nothing', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(service.requestSync('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(syncJobs.requestSync).not.toHaveBeenCalled();
    });
  });

  describe('loadMore', () => {
    it('queues a fetch of the page before the cursor, in epoch seconds', async () => {
      const before = new Date('2026-01-01T00:00:00.500Z');

      await expect(service.loadMore('acc1', 20, before)).resolves.toEqual({
        jobId: '6',
      });
      expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith(
        'acc1',
        20,
        Math.floor(before.getTime() / 1000),
      );
    });

    it('fetches the newest page when there is no cursor', async () => {
      await service.loadMore('acc1', 10, undefined);

      expect(syncJobs.enqueueBackfill).toHaveBeenCalledWith('acc1', 10, null);
    });

    it('is not found for a missing account, and queues nothing', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(
        service.loadMore('missing', 10, undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(syncJobs.enqueueBackfill).not.toHaveBeenCalled();
    });
  });
});
