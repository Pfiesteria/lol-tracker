// Starts a throwaway Postgres and Redis for the e2e tests and migrates the
// database. Needs Docker.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';

const DB_PACKAGE = join(__dirname, '..', '..', '..', '..', 'packages', 'db');
const PRISMA = join(DB_PACKAGE, 'node_modules', '.bin', 'prisma');

declare global {
  var __E2E_CONTAINERS__: { stop(): Promise<unknown> }[] | undefined;
}

export default async function globalSetup() {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16').start(),
    new RedisContainer('redis:7').start(),
  ]);
  globalThis.__E2E_CONTAINERS__ = [postgres, redis];

  const databaseUrl = postgres.getConnectionUri();
  // Read by setup/env.ts. Separate names, so a test can never fall back to
  // the DATABASE_URL in the repo's .env.
  process.env.E2E_DATABASE_URL = databaseUrl;
  process.env.E2E_REDIS_URL = redis.getConnectionUrl();

  const prisma = (...args: string[]) =>
    execFileSync(PRISMA, args, {
      cwd: DB_PACKAGE,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: 'utf8',
      stdio: 'pipe',
    });

  prisma('migrate', 'deploy');

  // Fails when schema.prisma has changes that no migration makes.
  try {
    prisma(
      'migrate',
      'diff',
      '--from-url',
      databaseUrl,
      '--to-schema-datamodel',
      'prisma/schema.prisma',
      '--exit-code',
    );
  } catch (err) {
    const { stdout, stderr } = err as { stdout?: string; stderr?: string };
    throw new Error(
      'The migrations do not build schema.prisma (create one with ' +
        `pnpm db:migrate):\n${stdout ?? ''}${stderr ?? ''}`,
    );
  }
}
