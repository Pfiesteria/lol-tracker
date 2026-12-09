import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  PrismaHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthIndicator } from './redis.health';

// How long each dependency gets to answer before it counts as down.
const CHECK_TIMEOUT_MS = 1_500;

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly redisHealth: RedisHealthIndicator,
    private readonly prisma: PrismaService,
  ) {}

  // Liveness: the process is up and serving requests.
  @Get()
  live() {
    return { ok: true };
  }

  // Readiness: Postgres and Redis answer. 503, naming what is down, if not.
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () =>
        this.prismaHealth.pingCheck('database', this.prisma, {
          timeout: CHECK_TIMEOUT_MS,
        }),
      () => this.redisHealth.pingCheck('redis', CHECK_TIMEOUT_MS),
    ]);
  }
}
