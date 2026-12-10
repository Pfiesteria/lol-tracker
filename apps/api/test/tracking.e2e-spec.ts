// Tracking a player end to end: the HTTP routes, the BullMQ worker, and the
// SQL stats against a real Postgres. Riot is faked.
import type {
  AccountDetails,
  AccountStats,
  ChampionsResponse,
  CreatedAccount,
  JobAccepted,
  MatchDetail,
  MatchesPage,
  PlayersOverview,
  SyncResult,
} from '@repo/contracts';
import { PrismaClient } from '@repo/db';
import request from 'supertest';
import {
  NEW_PLAYER_ICON,
  newerGame,
  olderGame,
  PLAYER,
  PLAYER_ICON,
  recentGames,
} from './fixtures/games';
import {
  bodyOf,
  createTestApp,
  resetStores,
  waitForJob,
  type TestApp,
} from './helpers/app';
import {
  allowOutsideRequests,
  blockOutsideRequests,
  fakeRiot,
  pendingRiotCalls,
} from './helpers/riot';

describe('Tracking a player (e2e)', () => {
  let app: TestApp;
  let prisma: PrismaClient;
  let accountId: string;
  const http = () => request(app.getHttpServer());
  const get = <T>(path: string) => bodyOf<T>(http().get(path).expect(200));

  beforeAll(async () => {
    await resetStores();
    blockOutsideRequests();
    prisma = new PrismaClient();
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    allowOutsideRequests();
  });

  afterEach(() => {
    // Every Riot call a test set up was made.
    expect(pendingRiotCalls()).toEqual([]);
  });

  it('looks the Riot ID up, saves the account and syncs its recent games', async () => {
    const typed = { gameName: 'player1', tagLine: 'tag' };
    fakeRiot.account(typed, PLAYER);
    fakeRiot.matchIds(PLAYER.puuid, ['NA1_1003', 'NA1_1002', 'NA1_1001']);
    fakeRiot.matches(recentGames());

    const created = await bodyOf<CreatedAccount>(
      http()
        .post('/accounts')
        .send({ ...typed, region: 'americas' })
        .expect(201),
    );
    accountId = created.id;

    // Riot's spelling of the name is kept.
    expect(created).toMatchObject({ gameName: 'Player1', tagLine: 'TAG' });
    expect(created.syncJobId).not.toBeNull();
    // No games yet, so no icon.
    expect(created.profileIconId).toBeNull();

    const job = await waitForJob(app, accountId, created.syncJobId!);
    expect(job.state).toBe('completed');
    expect(job.result).toMatchObject<Partial<SyncResult>>({
      matchCountFetched: 3,
      createdMatches: 3,
      failedMatches: 0,
    });

    const account = await get<AccountDetails>(`/accounts/${accountId}`);
    expect(account.platform).toBe('NA1');
    expect(account.lastSyncedAt).not.toBeNull();
    expect(account.profileIconId).toBe(PLAYER_ICON);
  });

  it('computes stats over the stored games', async () => {
    expect(await get<AccountStats>(`/accounts/${accountId}/stats`)).toEqual({
      accountId,
      totalGames: 3,
      wins: 3,
      losses: 0,
      winRatePercent: 100,
      averages: { kills: 1, deaths: 2, assists: 3, kda: 2 },
    });
  });

  it('lists the games newest first, with each mode', async () => {
    const page = await get<MatchesPage>(
      `/accounts/${accountId}/matches?limit=10`,
    );

    expect(page.total).toBe(3);
    expect(page.matches.map((m) => [m.matchId, m.gameMode, m.queueId])).toEqual(
      [
        ['NA1_1003', 'CLASSIC', 420],
        ['NA1_1002', 'CHERRY', 1750],
        ['NA1_1001', 'CLASSIC', 890],
      ],
    );
    expect(page.matches[0]).toMatchObject({
      championId: 101,
      win: true,
      kills: 1,
      deaths: 2,
      assists: 3,
      cs: 160,
      // Six slots and the trinket; empty slots are 0.
      items: [3006, 3031, 0, 0, 0, 0, 3340],
      summonerSpells: [4, 14],
      keystone: 8010,
    });
  });

  it('finds the account by Riot ID in any letter case', async () => {
    const found = await get<AccountDetails>(
      '/accounts/lookup?gameName=PLAYER1&tagLine=tag',
    );

    expect(found).toMatchObject({
      id: accountId,
      gameName: 'Player1',
      profileIconId: PLAYER_ICON,
    });
  });

  it('serves every player of a game, Arena trios by placement', async () => {
    const arena = await get<MatchDetail>('/matches/NA1_1002');

    expect(arena.teams.map((t) => [t.placement, t.players.length])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
      [4, 3],
      [5, 3],
      [6, 3],
    ]);
    const tracked = arena.teams
      .flatMap((t) => t.players)
      .filter((p) => p.accountId === accountId);
    expect(tracked.map((p) => p.puuid)).toEqual([PLAYER.puuid]);
  });

  it('keeps bots as players of a bot game', async () => {
    const bots = await get<MatchDetail>('/matches/NA1_1001');
    const players = bots.teams.flatMap((t) => t.players);

    expect(players).toHaveLength(10);
    expect(players.filter((p) => p.puuid === 'BOT')).toHaveLength(5);
  });

  it('Load more stores older games, skipping ones it already has', async () => {
    const oldest = '2026-12-01T13:00:00.000Z'; // NA1_1001's start
    // Riot's page ends at the cursor, so it repeats the oldest game shown.
    const queries = fakeRiot.matchIds(PLAYER.puuid, ['NA1_1001', 'NA1_1000']);
    fakeRiot.matches([olderGame()]);

    const { jobId } = await bodyOf<JobAccepted>(
      http()
        .post(
          `/accounts/${accountId}/matches/load-more?limit=10&before=${oldest}`,
        )
        .expect(202),
    );
    const job = await waitForJob(app, accountId, jobId);

    expect(job.result).toMatchObject<Partial<SyncResult>>({
      matchCountFetched: 2,
      createdMatches: 1,
      skippedMatches: 1,
    });
    expect(queries).toEqual([
      expect.objectContaining({
        count: '10',
        endTime: String(Date.parse(oldest) / 1000),
      }),
    ]);

    const page = await get<MatchesPage>(
      `/accounts/${accountId}/matches?limit=10&before=${oldest}`,
    );
    expect(page.matches.map((m) => m.matchId)).toEqual(['NA1_1000']);
  });

  it('counts the older loss in the stats and the champion table', async () => {
    const stats = await get<AccountStats>(`/accounts/${accountId}/stats`);
    expect(stats).toMatchObject({
      totalGames: 4,
      wins: 3,
      losses: 1,
      winRatePercent: 75,
    });

    const { champions } = await get<ChampionsResponse>(
      `/accounts/${accountId}/champions`,
    );
    expect(champions).toEqual([
      { championId: 101, games: 3, wins: 3, losses: 0, winRatePercent: 100 },
      { championId: 202, games: 1, wins: 0, losses: 1, winRatePercent: 0 },
    ]);
  });

  it('a later sync fetches only games it does not have', async () => {
    // Past the sync cooldown.
    await prisma.riotAccount.update({
      where: { id: accountId },
      data: { lastSyncedAt: new Date(Date.now() - 10 * 60_000) },
    });
    const queries = fakeRiot.matchIds(PLAYER.puuid, ['NA1_1004', 'NA1_1003']);
    fakeRiot.matches([newerGame()]);

    const { jobId } = await bodyOf<JobAccepted>(
      http().post(`/accounts/${accountId}/sync`).expect(202),
    );
    const job = await waitForJob(app, accountId, jobId);

    expect(job.result).toMatchObject<Partial<SyncResult>>({
      createdMatches: 1,
      skippedMatches: 1,
      failedMatches: 0,
    });
    // An incremental sync asks for games since the previous one.
    expect(queries[0]).toHaveProperty('startTime');

    const stats = await get<AccountStats>(`/accounts/${accountId}/stats`);
    expect(stats.totalGames).toBe(5);
    // The newest game's icon is the account's icon.
    const account = await get<AccountDetails>(`/accounts/${accountId}`);
    expect(account.profileIconId).toBe(NEW_PLAYER_ICON);
  });

  it("gives the home page the player's record and latest games", async () => {
    const overview = await get<PlayersOverview>(
      `/accounts/overview?ids=${accountId},not-an-account`,
    );

    expect(overview.players).toHaveLength(1);
    expect(overview.players[0]).toMatchObject({
      account: {
        id: accountId,
        gameName: PLAYER.gameName,
        profileIconId: NEW_PLAYER_ICON,
      },
      totalGames: 5,
      wins: 4,
      losses: 1,
      winRatePercent: 80,
      lastGame: { matchId: 'NA1_1004' },
    });
    expect(overview.latestGames.map((g) => g.matchId)).toEqual([
      'NA1_1004',
      'NA1_1003',
      'NA1_1002',
      'NA1_1001',
      'NA1_1000',
    ]);
    expect(overview.latestGames.every((g) => g.accountId === accountId)).toBe(
      true,
    );
    // Arena games carry the player's placement; others don't.
    const arena = overview.latestGames.find((g) => g.matchId === 'NA1_1002');
    expect(arena?.placement).toBe(1);
    expect(overview.latestGames[0].placement).toBeNull();

    const tooMany = Array.from({ length: 21 }, (_, i) => `a${i}`).join(',');
    await http().get(`/accounts/overview?ids=${tooMany}`).expect(400);
  });

  it('answers 404 for a Riot ID that Riot does not know', async () => {
    const typed = { gameName: 'Nobody', tagLine: 'NONE' };
    fakeRiot.account(typed, null);

    await http()
      .post('/accounts')
      .send({ ...typed, region: 'americas' })
      .expect(404);
  });
});
