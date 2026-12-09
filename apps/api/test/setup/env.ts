// Runs before each e2e test file, ahead of its imports: AppModule reads its
// configuration when it is first imported. Values set here win over the
// repo's .env.
const { E2E_DATABASE_URL, E2E_REDIS_URL } = process.env;
if (!E2E_DATABASE_URL || !E2E_REDIS_URL) {
  // Never fall back to the development database: the tests empty it.
  throw new Error('Run the e2e tests with test/jest-e2e.json (pnpm test:e2e)');
}

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: E2E_DATABASE_URL,
  REDIS_URL: E2E_REDIS_URL,
  // Riot is faked with nock; this key never leaves the process.
  RIOT_API_KEY: 'RGAPI-e2e-test',
  RIOT_REGION_ROUTING: 'americas',
  RIOT_RATE_LIMIT_CAP: '',
  AUTO_REFRESH_HOURS: '0',
  LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'silent',
});
