import type { JobsOptions } from 'bullmq';

export const SYNC_QUEUE = 'account-sync';

// Job names on the account-sync queue.
export const JOB = {
  // The account's newest matches.
  sync: 'sync',
  // Older matches before a cursor (Load more).
  backfill: 'backfill',
  // Scheduled: queue syncs for accounts that haven't synced in a while.
  refreshStale: 'refresh-stale',
  // Scheduled: try FAILED matches again.
  retryFailed: 'retry-failed',
  // At startup: rebuild matches stored by an older parser from their payload.
  reparse: 'reparse',
} as const;

export type SyncJobName = (typeof JOB)[keyof typeof JOB];

export type SyncJobData = { accountId: string };

export type BackfillJobData = {
  accountId: string;
  count: number;
  // Epoch seconds; matches played at or before it. Null means the newest.
  endTime: number | null;
};

export type SyncJobPayload =
  | SyncJobData
  | BackfillJobData
  | Record<string, never>;

// BullMQ runs lower numbers first: work a user is waiting on goes ahead of
// scheduled background work.
export const USER_PRIORITY = 1;
export const SCHEDULED_PRIORITY = 10;

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  // A rate limit or Riot outage fails the job; try again later.
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  // Keep finished jobs for an hour so clients can read their outcome.
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 3600, count: 1000 },
};

// A user may not start another sync this soon after the last one finished.
export const SYNC_COOLDOWN_MS = 2 * 60_000;

// First sync of an account: its most recent matches.
export const INITIAL_SYNC_COUNT = 10;
// Later syncs: everything since the last one, up to Riot's page size. Older
// games beyond that remain reachable through Load more.
export const INCREMENTAL_SYNC_COUNT = 100;
// Games still in progress at the last sync finish after it, so the window
// reaches back further than lastSyncedAt. Overlap costs nothing: stored
// matches are skipped.
export const INCREMENTAL_SYNC_OVERLAP_MS = 2 * 60 * 60_000;

export const REFRESH_STALE_EVERY_MS = 30 * 60_000;
export const REFRESH_STALE_BATCH = 25;
export const DEFAULT_AUTO_REFRESH_HOURS = 6;

export const RETRY_FAILED_EVERY_MS = 15 * 60_000;
export const RETRY_FAILED_BATCH = 20;
export const RETRY_FAILED_MAX_ATTEMPTS = 5;
export const RETRY_FAILED_MIN_AGE_MS = 15 * 60_000;

// Matches rebuilt per database round trip by the reparse job.
export const REPARSE_BATCH = 100;
