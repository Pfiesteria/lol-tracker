import request from 'supertest';
import { bodyOf, createTestApp, type TestApp } from './helpers/app';

describe('Health (e2e)', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health: the process is up', () =>
    request(app.getHttpServer()).get('/health').expect(200, { ok: true }));

  it('GET /health/ready: Postgres and Redis answer', async () => {
    const body = await bodyOf<{ status: string; details: object }>(
      request(app.getHttpServer()).get('/health/ready').expect(200),
    );

    expect(body).toMatchObject({
      status: 'ok',
      details: { database: { status: 'up' }, redis: { status: 'up' } },
    });
  });
});
