import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { SyncJobsService } from './sync-jobs.service';
import {
  JOB,
  SCHEDULED_PRIORITY,
  SYNC_COOLDOWN_MS,
  SYNC_QUEUE,
  USER_PRIORITY,
} from './sync-jobs.constants';

type FakeJob = {
  id: string;
  name: string;
  data: unknown;
  returnvalue?: unknown;
  failedReason?: string;
  getState: jest.Mock;
  changePriority: jest.Mock;
};

const fakeJob = (overrides: Partial<FakeJob> & { state?: string } = {}) => {
  const { state = 'waiting', ...rest } = overrides;
  return {
    id: '7',
    name: JOB.sync,
    data: { accountId: 'acc1' },
    getState: jest.fn().mockResolvedValue(state),
    changePriority: jest.fn().mockResolvedValue(undefined),
    ...rest,
  } as FakeJob;
};

describe('SyncJobsService', () => {
  let service: SyncJobsService;
  let queue: {
    add: jest.Mock;
    getJob: jest.Mock;
    getDeduplicationJobId: jest.Mock;
    upsertJobScheduler: jest.Mock;
    removeJobScheduler: jest.Mock;
  };
  let config: { get: jest.Mock };

  const addOptions = (call = 0) =>
    (queue.add.mock.calls as unknown[][])[call][2] as {
      priority: number;
      deduplication: { id: string };
      attempts: number;
    };

  beforeEach(async () => {
    queue = {
      add: jest.fn().mockResolvedValue({ id: '42' }),
      getJob: jest.fn().mockResolvedValue(undefined),
      getDeduplicationJobId: jest.fn().mockResolvedValue(null),
      upsertJobScheduler: jest.fn().mockResolvedValue(undefined),
      removeJobScheduler: jest.fn().mockResolvedValue(true),
    };
    config = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SyncJobsService,
        { provide: getQueueToken(SYNC_QUEUE), useValue: queue },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get(SyncJobsService);
  });

  describe('job schedulers', () => {
    it('registers auto-refresh and failed-match retries at low priority', async () => {
      await service.onModuleInit();

      const calls = queue.upsertJobScheduler.mock.calls as [
        string,
        { every: number },
        { opts: { priority: number } },
      ][];
      expect(calls.map((c) => c[0]).sort()).toEqual([
        JOB.refreshStale,
        JOB.retryFailed,
      ]);
      for (const [, , template] of calls) {
        expect(template.opts.priority).toBe(SCHEDULED_PRIORITY);
      }
    });

    it('queues one reparse of outdated matches ahead of scheduled work', async () => {
      await service.onModuleInit();

      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add).toHaveBeenCalledWith(
        JOB.reparse,
        {},
        expect.objectContaining({
          priority: USER_PRIORITY,
          deduplication: { id: JOB.reparse },
        }),
      );
    });

    it('removes the auto-refresh scheduler when AUTO_REFRESH_HOURS is 0', async () => {
      config.get.mockReturnValue(0);

      await service.onModuleInit();

      expect(queue.removeJobScheduler).toHaveBeenCalledWith(JOB.refreshStale);
      expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
      expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
        JOB.retryFailed,
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('requestSync', () => {
    it('queues a user-priority sync, deduplicated per account', async () => {
      const result = await service.requestSync('acc1', null);

      expect(result).toEqual({ jobId: '42' });
      expect(queue.add).toHaveBeenCalledWith(
        JOB.sync,
        { accountId: 'acc1' },
        expect.anything(),
      );
      expect(addOptions().priority).toBe(USER_PRIORITY);
      expect(addOptions().deduplication).toEqual({ id: 'sync:acc1' });
      expect(addOptions().attempts).toBe(3);
    });

    it('returns the sync already running instead of queueing another', async () => {
      queue.getDeduplicationJobId.mockResolvedValue('7');
      queue.getJob.mockResolvedValue(fakeJob({ state: 'active' }));

      const result = await service.requestSync('acc1', null);

      expect(result).toEqual({ jobId: '7' });
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('moves a queued scheduled sync ahead when a user asks for it', async () => {
      const job = fakeJob({ state: 'prioritized' });
      queue.getDeduplicationJobId.mockResolvedValue('7');
      queue.getJob.mockResolvedValue(job);

      await service.requestSync('acc1', null);

      expect(job.changePriority).toHaveBeenCalledWith({
        priority: USER_PRIORITY,
      });
    });

    it('refuses a sync within the cooldown, saying how long to wait', async () => {
      const lastSyncedAt = new Date(Date.now() - 30_000);

      const result = await service.requestSync('acc1', lastSyncedAt);

      expect(result.jobId).toBeNull();
      if (result.jobId !== null) throw new Error('expected a cooldown');
      expect(result.sinceLastSyncMs).toBeGreaterThanOrEqual(30_000);
      expect(result.retryAfterMs).toBeLessThanOrEqual(
        SYNC_COOLDOWN_MS - 30_000,
      );
      expect(result.retryAfterMs).toBeGreaterThan(SYNC_COOLDOWN_MS - 35_000);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('queues again once the cooldown has passed', async () => {
      const lastSyncedAt = new Date(Date.now() - SYNC_COOLDOWN_MS - 1_000);

      await expect(service.requestSync('acc1', lastSyncedAt)).resolves.toEqual({
        jobId: '42',
      });
    });

    it('ignores a leftover dedup key whose job has finished', async () => {
      queue.getDeduplicationJobId.mockResolvedValue('7');
      queue.getJob.mockResolvedValue(fakeJob({ state: 'completed' }));

      await expect(service.requestSync('acc1', null)).resolves.toEqual({
        jobId: '42',
      });
    });
  });

  describe('enqueueSync', () => {
    it('uses the given priority', async () => {
      await service.enqueueSync('acc1', SCHEDULED_PRIORITY);

      expect(addOptions().priority).toBe(SCHEDULED_PRIORITY);
      expect(addOptions().deduplication).toEqual({ id: 'sync:acc1' });
    });
  });

  describe('enqueueBackfill', () => {
    it('deduplicates by account, cursor and page size', async () => {
      const jobId = await service.enqueueBackfill('acc1', 10, 1_700_000_000);

      expect(jobId).toBe('42');
      expect(queue.add).toHaveBeenCalledWith(
        JOB.backfill,
        { accountId: 'acc1', count: 10, endTime: 1_700_000_000 },
        expect.anything(),
      );
      expect(addOptions().deduplication).toEqual({
        id: 'backfill:acc1:1700000000:10',
      });
      expect(addOptions().priority).toBe(USER_PRIORITY);
    });

    it('names the newest page "latest" when there is no cursor', async () => {
      await service.enqueueBackfill('acc1', 10, null);

      expect(addOptions().deduplication).toEqual({
        id: 'backfill:acc1:latest:10',
      });
    });
  });

  describe('activeSyncJobId', () => {
    it('is null when nothing is queued', async () => {
      await expect(service.activeSyncJobId('acc1')).resolves.toBeNull();
    });

    it("is the queued sync's ID", async () => {
      queue.getDeduplicationJobId.mockResolvedValue('7');
      queue.getJob.mockResolvedValue(fakeJob({ state: 'delayed' }));

      await expect(service.activeSyncJobId('acc1')).resolves.toBe('7');
      expect(queue.getDeduplicationJobId).toHaveBeenCalledWith('sync:acc1');
    });
  });

  describe('getStatus', () => {
    it.each([
      ['waiting', 'queued'],
      ['prioritized', 'queued'],
      ['delayed', 'queued'],
      ['active', 'running'],
      ['failed', 'failed'],
    ])('reports a %s job as %s', async (bullState, clientState) => {
      queue.getJob.mockResolvedValue(fakeJob({ state: bullState }));

      const status = await service.getStatus('acc1', '7');

      expect(status.state).toBe(clientState);
      expect(status.result).toBeNull();
    });

    it('includes the result once completed', async () => {
      queue.getJob.mockResolvedValue(
        fakeJob({ state: 'completed', returnvalue: { createdMatches: 3 } }),
      );

      await expect(service.getStatus('acc1', '7')).resolves.toEqual({
        jobId: '7',
        kind: JOB.sync,
        state: 'completed',
        result: { createdMatches: 3 },
        error: null,
      });
    });

    it('includes why the job failed', async () => {
      queue.getJob.mockResolvedValue(
        fakeJob({
          state: 'failed',
          failedReason: 'Invalid or expired Riot API key',
        }),
      );

      const status = await service.getStatus('acc1', '7');

      expect(status.error).toBe('Invalid or expired Riot API key');
    });

    it('is not found for an unknown job', async () => {
      await expect(service.getStatus('acc1', 'nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("is not found for another account's job", async () => {
      queue.getJob.mockResolvedValue(
        fakeJob({ data: { accountId: 'someone-else' } }),
      );

      await expect(service.getStatus('acc1', '7')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('is not found for scheduled jobs, which belong to no account', async () => {
      queue.getJob.mockResolvedValue(
        fakeJob({ name: JOB.retryFailed, data: {} }),
      );

      await expect(service.getStatus('acc1', '7')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
