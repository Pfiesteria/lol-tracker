// After a parser change, stored games are rebuilt from their saved Riot
// payloads when the API starts, without calling Riot.
import type { AccountStats, MatchesPage } from '@repo/contracts';
import { PrismaClient } from '@repo/db';
import request from 'supertest';
import { PARSER_VERSION } from '../src/match-sync/match-parser';
import { storeUnparsedGames } from './fixtures/games';
import {
  bodyOf,
  createTestApp,
  eventually,
  resetStores,
  type TestApp,
} from './helpers/app';
import {
  allowOutsideRequests,
  blockOutsideRequests,
  unexpectedRiotCalls,
} from './helpers/riot';

describe('Rebuilding stored games (e2e)', () => {
  let app: TestApp;
  let prisma: PrismaClient;
  let accountId: string;
  let riotCalls: string[];

  beforeAll(async () => {
    await resetStores();
    blockOutsideRequests();
    riotCalls = unexpectedRiotCalls();
    prisma = new PrismaClient();
    ({ id: accountId } = await storeUnparsedGames(prisma));
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    allowOutsideRequests();
  });

  it('rebuilds every stored game with all its players', async () => {
    await eventually(async () => {
      const outdated = await prisma.match.count({
        where: { parseVersion: { lt: PARSER_VERSION } },
      });
      expect(outdated).toBe(0);
    });

    // 10 + 18 (Arena) + 10 (bots) + 10 players.
    expect(await prisma.matchParticipant.count()).toBe(48);
    expect(await prisma.match.count({ where: { status: 'FAILED' } })).toBe(0);
  });

  it('serves the rebuilt games', async () => {
    const stats = await bodyOf<AccountStats>(
      request(app.getHttpServer())
        .get(`/accounts/${accountId}/stats`)
        .expect(200),
    );
    expect(stats).toMatchObject({
      totalGames: 4,
      wins: 3,
      losses: 1,
    });

    const page = await bodyOf<MatchesPage>(
      request(app.getHttpServer())
        .get(`/accounts/${accountId}/matches?limit=10`)
        .expect(200),
    );
    expect(page.matches.map((m) => m.matchId)).toEqual([
      'NA1_1003',
      'NA1_1002',
      'NA1_1001',
      'NA1_1000',
    ]);
  });

  it('made no Riot calls', () => {
    expect(riotCalls).toEqual([]);
  });
});
