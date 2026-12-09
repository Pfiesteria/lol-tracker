import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { MatchSyncService } from '../match-sync/match-sync.service';
import { SyncJobsProcessor } from './sync-jobs.processor';
import { SyncJobsService } from './sync-jobs.service';
import {
  INCREMENTAL_SYNC_COUNT,
  INCREMENTAL_SYNC_OVERLAP_MS,
  INITIAL_SYNC_COUNT,
  JOB,
  REFRESH_STALE_BATCH,
  REPARSE_BATCH,
  RETRY_FAILED_BATCH,
  RETRY_FAILED_MAX_ATTEMPTS,
  RETRY_FAILED_MIN_AGE_MS,
  SCHEDULED_PRIORITY,
} from './sync-jobs.constants';
import type { SyncJobName, SyncJobPayload } from './sync-jobs.constants';

const job = (name: string, data: unknown = {}) =>
  ({ name, data }) as Job<SyncJobPayload, unknown, SyncJobName>;

describe('SyncJobsProcessor', () => {
  let processor: SyncJobsProcessor;
  let prisma: {
    riotAccount: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
    };
    matchParticipant: { findFirst: jest.Mock };
  };
  let matchSync: {
    syncRecentMatches: jest.Mock;
    retryFailedMatches: jest.Mock;
    reparseOutdated: jest.Mock;
  };
  let jobs: { enqueueSync: jest.Mock };
  let config: { get: jest.Mock };

  const account = { id: 'acc1', puuid: 'puuid', region: 'europe' };
  const syncResult = { puuid: 'puuid', createdMatches: 2 };

  beforeEach(async () => {
    prisma = {
      riotAccount: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ ...account, lastSyncedAt: null }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      matchParticipant: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ match: { platformId: 'EUW1' } }),
      },
    };
    matchSync = {
      syncRecentMatches: jest.fn().mockResolvedValue(syncResult),
      retryFailedMatches: jest
        .fn()
        .mockResolvedValue({ retried: 0, recovered: 0 }),
      reparseOutdated: jest.fn().mockResolvedValue({ reparsed: 0, failed: 0 }),
    };
    jobs = { enqueueSync: jest.fn().mockResolvedValue('1') };
    config = { get: jest.fn((_key: string, fallback?: unknown) => fallback) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SyncJobsProcessor,
        { provide: PrismaService, useValue: prisma },
        { provide: MatchSyncService, useValue: matchSync },
        { provide: SyncJobsService, useValue: jobs },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    processor = module.get(SyncJobsProcessor);
  });

  describe('sync', () => {
    it("fetches an account's most recent matches on its first sync", async () => {
      const result = await processor.process(
        job(JOB.sync, { accountId: 'acc1' }),
      );

      expect(result).toBe(syncResult);
      expect(matchSync.syncRecentMatches).toHaveBeenCalledWith(
        expect.objectContaining(account),
        { count: INITIAL_SYNC_COUNT },
      );
    });

    it('fetches everything since shortly before the last sync afterwards', async () => {
      const lastSyncedAt = new Date('2026-12-01T12:00:00Z');
      prisma.riotAccount.findUnique.mockResolvedValue({
        ...account,
        lastSyncedAt,
      });

      await processor.process(job(JOB.sync, { accountId: 'acc1' }));

      expect(
        (matchSync.syncRecentMatches.mock.calls as unknown[][])[0][1],
      ).toEqual({
        count: INCREMENTAL_SYNC_COUNT,
        startTime:
          (lastSyncedAt.getTime() - INCREMENTAL_SYNC_OVERLAP_MS) / 1000,
      });
    });

    it('records when the sync started once it succeeds', async () => {
      const before = Date.now();

      await processor.process(job(JOB.sync, { accountId: 'acc1' }));

      const update = (
        prisma.riotAccount.update.mock.calls as unknown[][]
      )[0][0] as {
        where: { id: string };
        data: { lastSyncedAt: Date };
      };
      expect(update.where).toEqual({ id: 'acc1' });
      expect(update.data.lastSyncedAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(update.data.lastSyncedAt.getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
    });

    it("records the platform of the account's newest stored match", async () => {
      await processor.process(job(JOB.sync, { accountId: 'acc1' }));

      expect(prisma.matchParticipant.findFirst).toHaveBeenCalledWith({
        where: { puuid: 'puuid' },
        orderBy: { gameStartAt: 'desc' },
        select: { match: { select: { platformId: true } } },
      });
      const update = (
        prisma.riotAccount.update.mock.calls as unknown[][]
      )[0][0] as { data: { platform?: string } };
      expect(update.data.platform).toBe('EUW1');
    });

    it('keeps the platform it has when no stored match names one', async () => {
      prisma.matchParticipant.findFirst.mockResolvedValue(null);

      await processor.process(job(JOB.sync, { accountId: 'acc1' }));

      const update = (
        prisma.riotAccount.update.mock.calls as unknown[][]
      )[0][0] as { data: Record<string, unknown> };
      expect(update.data).not.toHaveProperty('platform');
    });

    it('leaves lastSyncedAt alone when the sync fails, so BullMQ retries it', async () => {
      matchSync.syncRecentMatches.mockRejectedValue(
        new HttpException('rate limited', HttpStatus.TOO_MANY_REQUESTS),
      );

      await expect(
        processor.process(job(JOB.sync, { accountId: 'acc1' })),
      ).rejects.toBeInstanceOf(HttpException);
      expect(prisma.riotAccount.update).not.toHaveBeenCalled();
    });

    it('fails without further retries when Riot rejects the API key', async () => {
      matchSync.syncRecentMatches.mockRejectedValue(
        new HttpException(
          'Invalid or expired Riot API key',
          HttpStatus.FORBIDDEN,
        ),
      );

      const attempt = processor.process(job(JOB.sync, { accountId: 'acc1' }));

      await expect(attempt).rejects.toBeInstanceOf(UnrecoverableError);
      await expect(attempt).rejects.toThrow('Invalid or expired Riot API key');
    });

    it('does nothing for an account that no longer exists', async () => {
      prisma.riotAccount.findUnique.mockResolvedValue(null);

      await expect(
        processor.process(job(JOB.sync, { accountId: 'gone' })),
      ).resolves.toBeNull();
      expect(matchSync.syncRecentMatches).not.toHaveBeenCalled();
    });
  });

  describe('backfill', () => {
    it('fetches the requested page before the cursor', async () => {
      await processor.process(
        job(JOB.backfill, {
          accountId: 'acc1',
          count: 10,
          endTime: 1_700_000_000,
        }),
      );

      expect(
        (matchSync.syncRecentMatches.mock.calls as unknown[][])[0][1],
      ).toEqual({
        count: 10,
        endTime: 1_700_000_000,
      });
    });

    it('fetches the newest page when there is no cursor', async () => {
      await processor.process(
        job(JOB.backfill, { accountId: 'acc1', count: 10, endTime: null }),
      );

      expect(
        (matchSync.syncRecentMatches.mock.calls as unknown[][])[0][1],
      ).toEqual({
        count: 10,
        endTime: undefined,
      });
    });

    it('does not count as a sync of the newest matches', async () => {
      await processor.process(
        job(JOB.backfill, {
          accountId: 'acc1',
          count: 10,
          endTime: 1_700_000_000,
        }),
      );

      expect(prisma.riotAccount.update).not.toHaveBeenCalled();
    });
  });

  describe('refresh-stale', () => {
    it('queues low-priority syncs for accounts not synced recently', async () => {
      prisma.riotAccount.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
      const before = Date.now();

      const result = await processor.process(job(JOB.refreshStale));

      expect(result).toEqual({ queued: 2 });
      expect(jobs.enqueueSync).toHaveBeenCalledWith('a', SCHEDULED_PRIORITY);
      expect(jobs.enqueueSync).toHaveBeenCalledWith('b', SCHEDULED_PRIORITY);

      const query = (
        prisma.riotAccount.findMany.mock.calls as unknown[][]
      )[0][0] as {
        where: { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: Date } }] };
        take: number;
      };
      expect(query.where.OR[0]).toEqual({ lastSyncedAt: null });
      // The default is 6 hours.
      const cutoff = query.where.OR[1].lastSyncedAt.lt.getTime();
      expect(before - cutoff).toBeGreaterThanOrEqual(6 * 3_600_000 - 1_000);
      expect(before - cutoff).toBeLessThanOrEqual(6 * 3_600_000);
      expect(query.take).toBe(REFRESH_STALE_BATCH);
    });

    it('does nothing when AUTO_REFRESH_HOURS is 0', async () => {
      config.get.mockReturnValue(0);

      await expect(processor.process(job(JOB.refreshStale))).resolves.toEqual({
        queued: 0,
      });
      expect(prisma.riotAccount.findMany).not.toHaveBeenCalled();
    });
  });

  describe('retry-failed', () => {
    it('retries a batch of failed matches', async () => {
      await processor.process(job(JOB.retryFailed));

      expect(matchSync.retryFailedMatches).toHaveBeenCalledWith({
        limit: RETRY_FAILED_BATCH,
        maxAttempts: RETRY_FAILED_MAX_ATTEMPTS,
        minAgeMs: RETRY_FAILED_MIN_AGE_MS,
      });
    });
  });

  describe('reparse', () => {
    it('rebuilds batches until no outdated match is left', async () => {
      matchSync.reparseOutdated
        .mockResolvedValueOnce({ reparsed: 100, failed: 0 })
        .mockResolvedValueOnce({ reparsed: 19, failed: 1 })
        .mockResolvedValueOnce({ reparsed: 0, failed: 0 });

      const result = await processor.process(job(JOB.reparse));

      expect(result).toEqual({ reparsed: 119, failed: 1 });
      expect(matchSync.reparseOutdated).toHaveBeenCalledTimes(3);
      expect(matchSync.reparseOutdated).toHaveBeenCalledWith(REPARSE_BATCH);
    });

    it('finishes straight away when nothing is outdated', async () => {
      await expect(processor.process(job(JOB.reparse))).resolves.toEqual({
        reparsed: 0,
        failed: 0,
      });
      expect(matchSync.reparseOutdated).toHaveBeenCalledTimes(1);
    });
  });

  it('fails a job of an unknown type', async () => {
    await expect(processor.process(job('mystery'))).rejects.toThrow(
      'Unknown job type: mystery',
    );
  });
});
