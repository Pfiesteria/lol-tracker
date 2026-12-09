import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';

// Checks Redis through the sync queue's own connection.
@Injectable()
export class RedisHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly syncJobs: SyncJobsService,
  ) {}

  async pingCheck(key: string, timeoutMs: number) {
    const check = this.indicator.check(key);
    let timer: NodeJS.Timeout | undefined;
    try {
      // While Redis is unreachable, BullMQ's client holds commands until it
      // reconnects instead of failing them, so the check sets its own limit.
      await Promise.race([
        this.syncJobs.ping(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`No answer within ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
      return check.up();
    } catch (err) {
      return check.down({
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
