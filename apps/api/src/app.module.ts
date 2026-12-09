import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import * as Joi from 'joi';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { AccountsModule } from './accounts/accounts.module';
import { REGIONAL_ROUTES } from './riot/riot.service';
import { RetryAfterFilter } from './common/retryable-http.exception';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The repo's one .env, three levels above both src/ and dist/
      // (apps/api/dist). Variables already set in the environment (as in
      // Docker) take precedence, and a missing file is fine.
      envFilePath: join(__dirname, '..', '..', '..', '.env'),
      // Fail fast at startup if required configuration is missing.
      validationSchema: Joi.object({
        DATABASE_URL: Joi.string().required(),
        REDIS_URL: Joi.string().required(),
        RIOT_API_KEY: Joi.string().required(),
        RIOT_REGION_ROUTING: Joi.string()
          .valid(...REGIONAL_ROUTES)
          .default('americas'),
        // Optional ceiling on Riot usage per region, as "requests:seconds"
        // pairs (e.g. "50:120"), enforced on top of the key's own limits.
        RIOT_RATE_LIMIT_CAP: Joi.string()
          .pattern(/^\d+:\d+(,\d+:\d+)*$/)
          .allow('')
          .optional(),
        // Re-sync accounts not synced for this many hours; 0 turns it off.
        AUTO_REFRESH_HOURS: Joi.number().min(0).default(6),
        PORT: Joi.number().default(3001),
        CORS_ORIGIN: Joi.string().default('http://localhost:3000'),
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
        LOG_LEVEL: Joi.string()
          .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
          .default('info'),
        // Proxy hops to trust for the visitor's IP (X-Forwarded-For). Only
        // for a reverse proxy that sets the header; 0 ignores it.
        TRUST_PROXY: Joi.number().integer().min(0).default(0),
      }),
    }),
    // JSON log lines (readable ones in development), including one per
    // request.
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('LOG_LEVEL'),
          transport:
            config.get<string>('NODE_ENV') === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
          autoLogging: {
            ignore: (req) => req.url?.startsWith('/health') ?? false,
          },
          serializers: {
            // `ip` is Express's req.ip, which follows TRUST_PROXY.
            req: (req: {
              id: unknown;
              method: string;
              url: string;
              raw: { ip?: string };
            }) => ({
              id: req.id,
              method: req.method,
              url: req.url,
              ip: req.raw.ip,
            }),
            res: (res: { statusCode: number }) => ({
              statusCode: res.statusCode,
            }),
          },
          redact: ['req.headers.cookie', 'req.headers.authorization'],
        },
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
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: RetryAfterFilter },
  ],
})
export class AppModule {}
