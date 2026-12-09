import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as Joi from 'joi';
import { AppController } from './app.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AccountsModule } from './accounts/accounts.module';
import { REGIONAL_ROUTES } from './riot/riot.service';
import { RetryAfterFilter } from './common/retryable-http.exception';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Fail fast at startup if required configuration is missing.
      validationSchema: Joi.object({
        DATABASE_URL: Joi.string().required(),
        REDIS_URL: Joi.string().required(),
        RIOT_API_KEY: Joi.string().required(),
        RIOT_REGION_ROUTING: Joi.string()
          .valid(...REGIONAL_ROUTES)
          .default('americas'),
        // Starting application rate limits ("requests:seconds" pairs); Riot's
        // response headers replace them after the first request.
        RIOT_APP_RATE_LIMITS: Joi.string()
          .pattern(/^\d+:\d+(,\d+:\d+)*$/)
          .default('20:1,100:120'),
        // Re-sync accounts not synced for this many hours; 0 turns it off.
        AUTO_REFRESH_HOURS: Joi.number().min(0).default(6),
        PORT: Joi.number().default(3001),
        CORS_ORIGIN: Joi.string().default('http://localhost:3000'),
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
      }),
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: { url: config.getOrThrow<string>('REDIS_URL') },
      }),
    }),
    // Backstop for every route; Riot-calling routes set tighter limits.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    PrismaModule,
    AccountsModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: RetryAfterFilter },
  ],
})
export class AppModule {}
