import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { RiotModule } from '../riot/riot.module';
import { SyncJobsModule } from '../sync-jobs/sync-jobs.module';
import { StatsModule } from '../stats/stats.module';
import { MatchesModule } from '../matches/matches.module';

// Account lookup, stats and match history. Riot ID lookups go through
// RiotModule; fetching matches runs as background jobs (SyncJobsModule).
@Module({
  imports: [RiotModule, SyncJobsModule, StatsModule, MatchesModule],
  controllers: [AccountsController],
  providers: [AccountsService],
})
export class AccountsModule {}
