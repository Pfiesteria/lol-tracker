import { Module } from '@nestjs/common';
import { StatsService } from './stats.service';

// Aggregate stats over the stored games of an account.
@Module({
  providers: [StatsService],
  exports: [StatsService],
})
export class StatsModule {}
