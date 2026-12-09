import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@repo/db';
import type { JobStatus } from '@repo/contracts';
import { Redis } from 'ioredis';
import { Logger } from 'nestjs-pino';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { createValidationPipe } from '../../src/validation';

export type TestApp = INestApplication<App>;

// The real AppModule over the test containers, set up like main.ts.
export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.useGlobalPipes(createValidationPipe());
  await app.init();
  return app;
}

// Empties the test database and Redis. Call before creating the app.
export async function resetStores() {
  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "MatchParticipant", "Match", "RiotAccount" CASCADE',
    );
  } finally {
    await prisma.$disconnect();
  }
  const redis = new Redis(process.env.REDIS_URL!);
  try {
    await redis.flushall();
  } finally {
    redis.disconnect();
  }
}

// A response's JSON body, typed as the route's contract.
export async function bodyOf<T>(
  response: PromiseLike<{ body: unknown }>,
): Promise<T> {
  return (await response).body as T;
}

// Polls a job until it finishes.
export async function waitForJob(
  app: TestApp,
  accountId: string,
  jobId: string,
  timeoutMs = 30_000,
): Promise<JobStatus> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await bodyOf<JobStatus>(
      request(app.getHttpServer())
        .get(`/accounts/${accountId}/jobs/${jobId}`)
        .expect(200),
    );
    if (job.state === 'completed' || job.state === 'failed') return job;
    if (Date.now() > deadline) {
      throw new Error(`Job ${jobId} is still ${job.state}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Waits until `check` passes, for state the app changes in the background.
export async function eventually(
  check: () => Promise<void>,
  timeoutMs = 30_000,
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}
