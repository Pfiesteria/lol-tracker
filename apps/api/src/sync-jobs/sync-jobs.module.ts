import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MatchSyncModule } from '../match-sync/match-sync.module';
import { SYNC_QUEUE } from './sync-jobs.constants';
import { SyncJobsProcessor } from './sync-jobs.processor';
import { SyncJobsService } from './sync-jobs.service';

// Background syncing of Riot match data. The worker runs in the API process;
// moving SyncJobsProcessor to its own app later only needs this module.
// Note that the Riot rate limiter is per process (see RiotRateLimiter).
@Module({
  imports: [BullModule.registerQueue({ name: SYNC_QUEUE }), MatchSyncModule],
  providers: [SyncJobsService, SyncJobsProcessor],
  exports: [SyncJobsService],
})
export class SyncJobsModule {}
