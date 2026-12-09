import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { SyncJobsModule } from '../sync-jobs/sync-jobs.module';
import { HealthController } from './health.controller';
import { RedisHealthIndicator } from './redis.health';

@Module({
  imports: [TerminusModule, SyncJobsModule],
  controllers: [HealthController],
  providers: [RedisHealthIndicator],
})
export class HealthModule {}
