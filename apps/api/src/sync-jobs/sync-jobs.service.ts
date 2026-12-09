import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Job, JobState, Queue } from 'bullmq';
import type { JobStatus } from '@repo/contracts';
import {
  DEFAULT_AUTO_REFRESH_HOURS,
  DEFAULT_JOB_OPTIONS,
  JOB,
  REFRESH_STALE_EVERY_MS,
  RETRY_FAILED_EVERY_MS,
  SCHEDULED_PRIORITY,
  SYNC_COOLDOWN_MS,
  SYNC_QUEUE,
  USER_PRIORITY,
} from './sync-jobs.constants';
import type { SyncJobName, SyncJobPayload } from './sync-jobs.constants';

export type SyncQueue = Queue<SyncJobPayload, unknown, SyncJobName>;

// Outcome of asking for a sync.
export type SyncRequest =
  | { jobId: string }
  // The account synced too recently; nothing was queued.
  | { jobId: null; retryAfterMs: number; sinceLastSyncMs: number };

const UNFINISHED: ReadonlySet<JobState | 'unknown'> = new Set([
  'active',
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
]);

function toClientState(state: JobState | 'unknown'): JobStatus['state'] {
  if (state === 'completed' || state === 'failed') return state;
  if (state === 'active') return 'running';
  return 'queued';
}

// Starts and reports on account sync jobs. The jobs themselves run in
// SyncJobsProcessor.
@Injectable()
export class SyncJobsService implements OnModuleInit {
  private readonly logger = new Logger(SyncJobsService.name);

  constructor(
    @InjectQueue(SYNC_QUEUE) private readonly queue: SyncQueue,
    private readonly config: ConfigService,
  ) {}

  // A round trip to Redis on the queue's connection (reading one key), for
  // the health check.
  async ping(): Promise<void> {
    await this.queue.getVersion();
  }

  // Registers the recurring jobs, and queues a reparse of matches stored by an
  // older parser. Both are safe to repeat on every start.
  async onModuleInit() {
    const autoRefreshHours = this.config.get<number>(
      'AUTO_REFRESH_HOURS',
      DEFAULT_AUTO_REFRESH_HOURS,
    );

    if (autoRefreshHours > 0) {
      await this.queue.upsertJobScheduler(
        JOB.refreshStale,
        { every: REFRESH_STALE_EVERY_MS },
        {
          name: JOB.refreshStale,
          data: {},
          opts: { ...DEFAULT_JOB_OPTIONS, priority: SCHEDULED_PRIORITY },
        },
      );
    } else {
      await this.queue.removeJobScheduler(JOB.refreshStale);
    }

    await this.queue.upsertJobScheduler(
      JOB.retryFailed,
      { every: RETRY_FAILED_EVERY_MS },
      {
        name: JOB.retryFailed,
        data: {},
        opts: { ...DEFAULT_JOB_OPTIONS, priority: SCHEDULED_PRIORITY },
      },
    );

    // Ahead of scheduled work: until it finishes, stats leave out the
    // matches it hasn't rebuilt yet. It makes no Riot calls.
    await this.queue.add(
      JOB.reparse,
      {},
      {
        ...DEFAULT_JOB_OPTIONS,
        priority: USER_PRIORITY,
        deduplication: { id: JOB.reparse },
      },
    );

    this.logger.log(
      `Job schedulers ready (auto-refresh ${autoRefreshHours > 0 ? `after ${autoRefreshHours}h` : 'off'})`,
    );
  }

  // A sync a user asked for. Returns the sync already queued or running for
  // the account if there is one, moved ahead of scheduled work. Otherwise
  // queues a new one, unless the account synced within the cooldown.
  async requestSync(
    accountId: string,
    lastSyncedAt: Date | null,
  ): Promise<SyncRequest> {
    const active = await this.activeSyncJob(accountId);
    if (active) {
      if ((await active.getState()) === 'prioritized') {
        await active.changePriority({ priority: USER_PRIORITY });
      }
      return { jobId: active.id! };
    }

    if (lastSyncedAt) {
      const sinceLastSyncMs = Date.now() - lastSyncedAt.getTime();
      if (sinceLastSyncMs < SYNC_COOLDOWN_MS) {
        return {
          jobId: null,
          retryAfterMs: SYNC_COOLDOWN_MS - sinceLastSyncMs,
          sinceLastSyncMs,
        };
      }
    }

    return { jobId: await this.enqueueSync(accountId, USER_PRIORITY) };
  }

  // Queues a sync of the account's newest matches. At most one per account
  // is queued or running at a time: adding another returns that one's ID.
  async enqueueSync(accountId: string, priority: number): Promise<string> {
    const job = await this.queue.add(
      JOB.sync,
      { accountId },
      {
        ...DEFAULT_JOB_OPTIONS,
        priority,
        deduplication: { id: syncDedupId(accountId) },
      },
    );
    return job.id!;
  }

  // Queues a fetch of up to `count` matches played at or before `endTime`.
  async enqueueBackfill(
    accountId: string,
    count: number,
    endTime: number | null,
  ): Promise<string> {
    const job = await this.queue.add(
      JOB.backfill,
      { accountId, count, endTime },
      {
        ...DEFAULT_JOB_OPTIONS,
        priority: USER_PRIORITY,
        deduplication: {
          id: `backfill:${accountId}:${endTime ?? 'latest'}:${count}`,
        },
      },
    );
    return job.id!;
  }

  // ID of the sync queued or running for the account, if any.
  async activeSyncJobId(accountId: string): Promise<string | null> {
    return (await this.activeSyncJob(accountId))?.id ?? null;
  }

  // Status of one of the account's jobs. Unknown jobs, finished jobs past
  // their retention, and other accounts' jobs are all "not found".
  async getStatus(accountId: string, jobId: string): Promise<JobStatus> {
    const job = await this.queue.getJob(jobId);
    const data = job?.data as Partial<{ accountId: string }> | undefined;
    if (!job || data?.accountId !== accountId) {
      throw new NotFoundException('Job not found');
    }

    const state = toClientState(await job.getState());
    return {
      jobId,
      kind: job.name,
      state,
      result: state === 'completed' ? (job.returnvalue ?? null) : null,
      error: job.failedReason || null,
    };
  }

  private async activeSyncJob(accountId: string): Promise<Job | null> {
    const id = await this.queue.getDeduplicationJobId(syncDedupId(accountId));
    if (!id) return null;
    const job = await this.queue.getJob(id);
    if (!job) return null;
    return UNFINISHED.has(await job.getState()) ? job : null;
  }
}

function syncDedupId(accountId: string): string {
  return `sync:${accountId}`;
}
