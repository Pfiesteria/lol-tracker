import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { RiotModule } from '../riot/riot.module';
import { SyncJobsModule } from '../sync-jobs/sync-jobs.module';

// Account lookup, stats and match history. Riot ID lookups go through
// RiotModule; fetching matches runs as background jobs (SyncJobsModule).
@Module({
  imports: [RiotModule, SyncJobsModule],
  controllers: [AccountsController],
})
export class AccountsModule {}
