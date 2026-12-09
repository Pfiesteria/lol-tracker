import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { MatchSyncService } from '../match-sync/match-sync.service';
import type {
  ReparseResult,
  SyncOptions,
} from '../match-sync/match-sync.service';
import { SyncJobsService } from './sync-jobs.service';
import {
  DEFAULT_AUTO_REFRESH_HOURS,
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
  SYNC_QUEUE,
} from './sync-jobs.constants';
import type {
  BackfillJobData,
  SyncJobData,
  SyncJobName,
  SyncJobPayload,
} from './sync-jobs.constants';

// Runs account-sync jobs. It lives in the API process for now; Riot's rate
// limit, not job concurrency, sets the pace.
@Processor(SYNC_QUEUE, { concurrency: 2 })
export class SyncJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(SyncJobsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly matchSync: MatchSyncService,
    private readonly jobs: SyncJobsService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async process(
    job: Job<SyncJobPayload, unknown, SyncJobName>,
  ): Promise<unknown> {
    try {
      return await this.run(job);
    } catch (err) {
      // A rejected API key fails every attempt until the key is replaced
      // (which needs a restart), so don't spend the remaining retries.
      if (
        err instanceof HttpException &&
        err.getStatus() === (HttpStatus.FORBIDDEN as number)
      ) {
        throw new UnrecoverableError(err.message);
      }
      throw err;
    }
  }

  private run(job: Job<SyncJobPayload, unknown, SyncJobName>) {
    switch (job.name) {
      case JOB.sync:
        return this.sync(job.data as SyncJobData);
      case JOB.backfill:
        return this.backfill(job.data as BackfillJobData);
      case JOB.refreshStale:
        return this.refreshStale();
      case JOB.retryFailed:
        return this.matchSync.retryFailedMatches({
          limit: RETRY_FAILED_BATCH,
          maxAttempts: RETRY_FAILED_MAX_ATTEMPTS,
          minAgeMs: RETRY_FAILED_MIN_AGE_MS,
        });
      case JOB.reparse:
        return this.reparse();
      default:
        throw new Error(`Unknown job type: ${String(job.name)}`);
    }
  }

  // Fetches the account's newest matches: its 10 most recent on the first
  // sync, then everything since the previous sync.
  private async sync({ accountId }: SyncJobData) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id: accountId },
      select: { id: true, puuid: true, region: true, lastSyncedAt: true },
    });
    if (!account) return null;

    // Taken before fetching, so games that end during the sync are caught
    // by the next one.
    const startedAt = new Date();
    const options: SyncOptions = account.lastSyncedAt
      ? {
          count: INCREMENTAL_SYNC_COUNT,
          startTime: Math.floor(
            (account.lastSyncedAt.getTime() - INCREMENTAL_SYNC_OVERLAP_MS) /
              1000,
          ),
        }
      : { count: INITIAL_SYNC_COUNT };

    const result = await this.matchSync.syncRecentMatches(account, options);

    // The platform the account plays on, from its newest stored match.
    const newest = await this.prisma.matchParticipant.findFirst({
      where: { puuid: account.puuid },
      orderBy: { gameStartAt: 'desc' },
      select: { match: { select: { platformId: true } } },
    });

    await this.prisma.riotAccount.update({
      where: { id: accountId },
      data: {
        lastSyncedAt: startedAt,
        ...(newest?.match.platformId
          ? { platform: newest.match.platformId }
          : {}),
      },
    });
    return result;
  }

  private async backfill({ accountId, count, endTime }: BackfillJobData) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id: accountId },
      select: { id: true, puuid: true, region: true },
    });
    if (!account) return null;

    return this.matchSync.syncRecentMatches(account, {
      count,
      endTime: endTime ?? undefined,
    });
  }

  // Rebuilds every match stored by an older parser, a batch at a time. Each
  // batch removes its matches from the outdated set, so this ends.
  private async reparse(): Promise<ReparseResult> {
    const total: ReparseResult = { reparsed: 0, failed: 0 };
    for (;;) {
      const batch = await this.matchSync.reparseOutdated(REPARSE_BATCH);
      if (batch.reparsed + batch.failed === 0) break;
      total.reparsed += batch.reparsed;
      total.failed += batch.failed;
    }
    if (total.reparsed + total.failed > 0) {
      this.logger.log(
        `Rebuilt ${total.reparsed} match(es) from stored payloads; ${total.failed} failed`,
      );
    }
    return total;
  }

  // Queues low-priority syncs for accounts that haven't synced within
  // AUTO_REFRESH_HOURS, least recently synced first.
  private async refreshStale() {
    const hours = this.config.get<number>(
      'AUTO_REFRESH_HOURS',
      DEFAULT_AUTO_REFRESH_HOURS,
    );
    if (hours <= 0) return { queued: 0 };

    const staleBefore = new Date(Date.now() - hours * 3_600_000);
    const stale = await this.prisma.riotAccount.findMany({
      where: {
        OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: staleBefore } }],
      },
      select: { id: true },
      orderBy: { lastSyncedAt: { sort: 'asc', nulls: 'first' } },
      take: REFRESH_STALE_BATCH,
    });

    for (const { id } of stale) {
      await this.jobs.enqueueSync(id, SCHEDULED_PRIORITY);
    }
    if (stale.length > 0) {
      this.logger.log(`Queued auto-refresh for ${stale.length} account(s)`);
    }
    return { queued: stale.length };
  }
}
