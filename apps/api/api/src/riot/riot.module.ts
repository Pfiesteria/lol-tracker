import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import {
  DEV_KEY_APP_LIMITS,
  parseRateLimits,
  RIOT_CLOCK,
  RiotRateLimiter,
  systemClock,
} from './rate-limiter';
import type { Clock } from './rate-limiter';
import { RiotService } from './riot.service';

// Axios has no timeout by default, so a hung Riot request would hang forever.
const RIOT_HTTP_TIMEOUT_MS = 10_000;

@Module({
  imports: [
    // Every request carries the API key, so it's set once here instead of
    // being passed through each call.
    HttpModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        timeout: RIOT_HTTP_TIMEOUT_MS,
        headers: { 'X-Riot-Token': config.getOrThrow<string>('RIOT_API_KEY') },
      }),
    }),
  ],
  providers: [
    RiotService,
    { provide: RIOT_CLOCK, useValue: systemClock },
    {
      // One limiter for the whole process, so every caller shares the budget.
      provide: RiotRateLimiter,
      inject: [ConfigService, RIOT_CLOCK],
      useFactory: (config: ConfigService, clock: Clock) =>
        new RiotRateLimiter(
          parseRateLimits(config.get<string>('RIOT_APP_RATE_LIMITS')) ??
            DEV_KEY_APP_LIMITS,
          clock,
        ),
    },
  ],
  exports: [RiotService],
})
export class RiotModule {}
