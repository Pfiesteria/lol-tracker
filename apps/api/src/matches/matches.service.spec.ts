import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { MatchIngestStatus } from '@repo/db';
import type { MatchPlayer } from '@repo/contracts';
import { groupIntoTeams, MatchesService } from './matches.service';
import { PrismaService } from '../prisma/prisma.service';

// The numbers of one player's game, as stored.
const gameStats = (overrides: Record<string, unknown> = {}) => ({
  championId: 103,
  championName: 'Ahri',
  position: 'MIDDLE',
  win: true,
  remake: false,
  kills: 5,
  deaths: 2,
  assists: 7,
  champLevel: 16,
  cs: 210,
  goldEarned: 12_000,
  damageToChampions: 25_000,
  damageTaken: 15_000,
  visionScore: 20,
  items: [3089, 0, 0, 0, 0, 0, 3340],
  summonerSpells: [4, 14],
  keystone: 8112,
  primaryStyle: 8100,
  secondaryStyle: 8200,
  ...overrides,
});

const player = (
  participantId: number,
  overrides: Partial<MatchPlayer> = {},
): MatchPlayer =>
  ({
    ...gameStats(),
    participantId,
    puuid: `puuid-${participantId}`,
    riotIdGameName: `Player${participantId}`,
    riotIdTagline: 'TAG',
    teamId: participantId <= 5 ? 100 : 200,
    win: participantId <= 5,
    subteamId: null,
    placement: null,
    accountId: null,
    ...overrides,
  }) as MatchPlayer;

describe('MatchesService', () => {
  let service: MatchesService;
  let prisma: {
    matchParticipant: {
      count: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
    };
    match: { findUnique: jest.Mock };
    riotAccount: { findMany: jest.Mock };
  };

  const firstArg = (mock: jest.Mock) => (mock.mock.calls as unknown[][])[0][0];

  beforeEach(async () => {
    prisma = {
      matchParticipant: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      match: { findUnique: jest.fn() },
      riotAccount: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [MatchesService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(MatchesService);
  });

  describe('page', () => {
    const account = { id: 'acc1', puuid: 'p' };

    it("reads the player's games newest first, by puuid", async () => {
      await service.page(account, { limit: 10 });

      const args = firstArg(prisma.matchParticipant.findMany) as {
        where: unknown;
        orderBy: unknown;
        take: number;
        skip: number;
      };
      expect(args.where).toEqual({ puuid: 'p' });
      expect(args.orderBy).toEqual([
        { gameStartAt: 'desc' },
        { matchId: 'desc' },
      ]);
      expect(args.take).toBe(10);
      expect(args.skip).toBe(0);
      expect(prisma.matchParticipant.count).toHaveBeenCalledWith({
        where: { puuid: 'p' },
      });
    });

    it('limits the page to games before the cursor, but not the total', async () => {
      const before = new Date('2026-01-01T00:00:00Z');

      await service.page(account, { limit: 5, offset: 2, before });

      const args = firstArg(prisma.matchParticipant.findMany) as {
        where: unknown;
        skip: number;
      };
      expect(args.where).toEqual({ puuid: 'p', gameStartAt: { lt: before } });
      expect(args.skip).toBe(2);
      expect(prisma.matchParticipant.count).toHaveBeenCalledWith({
        where: { puuid: 'p' },
      });
    });

    it("returns each game with the player's details", async () => {
      prisma.matchParticipant.count.mockResolvedValue(42);
      prisma.matchParticipant.findMany.mockResolvedValue([
        {
          ...gameStats(),
          matchId: 'NA1_1',
          queueId: 420,
          gameStartAt: new Date('2026-12-01T20:00:00Z'),
          match: { durationSec: 1800, patch: '16.12', gameMode: 'CLASSIC' },
        },
      ]);

      await expect(service.page(account, { limit: 10 })).resolves.toEqual({
        accountId: 'acc1',
        total: 42,
        matches: [
          {
            ...gameStats(),
            matchId: 'NA1_1',
            queueId: 420,
            gameStartAt: '2026-12-01T20:00:00.000Z',
            durationSec: 1800,
            patch: '16.12',
            gameMode: 'CLASSIC',
          },
        ],
      });
    });
  });

  // A stored game as the summary query returns it.
  const summaryRow = (
    matchId: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    ...gameStats(),
    matchId,
    queueId: 1700,
    gameStartAt: new Date('2026-12-01T20:00:00Z'),
    placement: 2,
    match: { durationSec: 1100, patch: '16.12', gameMode: 'CHERRY' },
    ...overrides,
  });

  const summary = (matchId: string) => ({
    ...gameStats(),
    matchId,
    queueId: 1700,
    gameStartAt: '2026-12-01T20:00:00.000Z',
    placement: 2,
    durationSec: 1100,
    patch: '16.12',
    gameMode: 'CHERRY',
  });

  describe('lastGames', () => {
    it("reads each player's newest game, newest first", async () => {
      prisma.matchParticipant.findFirst.mockImplementation(
        ({ where }: { where: { puuid: string } }) =>
          Promise.resolve(where.puuid === 'p1' ? summaryRow('NA1_1') : null),
      );

      const games = await service.lastGames(['p1', 'p2']);

      expect(prisma.matchParticipant.findFirst).toHaveBeenCalledTimes(2);
      const args = firstArg(prisma.matchParticipant.findFirst) as {
        where: unknown;
        orderBy: unknown;
      };
      expect(args.where).toEqual({ puuid: 'p1' });
      expect(args.orderBy).toEqual([
        { gameStartAt: 'desc' },
        { matchId: 'desc' },
      ]);
      // p2 has no games, so it has no entry.
      expect([...games]).toEqual([['p1', summary('NA1_1')]]);
    });
  });

  describe('latestFor', () => {
    it("reads the players' newest games in one query", async () => {
      prisma.matchParticipant.findMany.mockResolvedValue([
        { ...summaryRow('NA1_2'), puuid: 'p2' },
        { ...summaryRow('NA1_1'), puuid: 'p1' },
      ]);

      await expect(service.latestFor(['p1', 'p2'], 6)).resolves.toEqual([
        { puuid: 'p2', game: summary('NA1_2') },
        { puuid: 'p1', game: summary('NA1_1') },
      ]);

      const args = firstArg(prisma.matchParticipant.findMany) as {
        where: unknown;
        orderBy: unknown;
        take: number;
      };
      expect(args.where).toEqual({ puuid: { in: ['p1', 'p2'] } });
      expect(args.orderBy).toEqual([
        { gameStartAt: 'desc' },
        { matchId: 'desc' },
      ]);
      expect(args.take).toBe(6);
    });

    it('makes no query for no players', async () => {
      await expect(service.latestFor([], 6)).resolves.toEqual([]);
      expect(prisma.matchParticipant.findMany).not.toHaveBeenCalled();
    });
  });

  describe('getMatch', () => {
    const storedMatch = (participants: unknown[]) => ({
      status: MatchIngestStatus.INGESTED,
      queueId: 420,
      gameMode: 'CLASSIC',
      mapId: 11,
      platformId: 'NA1',
      gameStartAt: new Date('2026-12-01T20:00:00Z'),
      durationSec: 1800,
      patch: '16.12',
      participants,
    });

    it('returns every player, in teams, marking tracked accounts', async () => {
      // As stored: a player row has no accountId.
      const players = Array.from({ length: 10 }, (_, i) => {
        const stored: Partial<MatchPlayer> = player(i + 1);
        delete stored.accountId;
        return stored;
      });
      prisma.match.findUnique.mockResolvedValue(storedMatch(players));
      prisma.riotAccount.findMany.mockResolvedValue([
        { id: 'acc1', puuid: 'puuid-3' },
      ]);

      const detail = await service.getMatch('NA1_1');

      expect(detail).toMatchObject({
        matchId: 'NA1_1',
        queueId: 420,
        gameMode: 'CLASSIC',
        platformId: 'NA1',
        gameStartAt: '2026-12-01T20:00:00.000Z',
        durationSec: 1800,
      });
      expect(detail.teams.map((t) => [t.id, t.win, t.players.length])).toEqual([
        [100, true, 5],
        [200, false, 5],
      ]);
      const tracked = detail.teams
        .flatMap((t) => t.players)
        .filter((p) => p.accountId);
      expect(tracked).toEqual([
        expect.objectContaining({ puuid: 'puuid-3', accountId: 'acc1' }),
      ]);
      expect(firstArg(prisma.riotAccount.findMany)).toEqual({
        where: {
          puuid: {
            in: Array.from({ length: 10 }, (_, i) => `puuid-${i + 1}`),
          },
        },
        select: { id: true, puuid: true },
      });
    });

    it.each([
      ['a match that is not stored', null],
      [
        'a match that failed to ingest',
        { status: MatchIngestStatus.FAILED, participants: [] },
      ],
    ])('is not found for %s', async (_label, stored) => {
      prisma.match.findUnique.mockResolvedValue(stored);

      await expect(service.getMatch('NA1_1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});

describe('groupIntoTeams', () => {
  it('splits a normal game into teams 100 and 200', () => {
    const players = [player(6), player(1), player(7), player(2)];

    const teams = groupIntoTeams(players);

    expect(teams.map((t) => t.id)).toEqual([100, 200]);
    expect(teams[0]).toMatchObject({ win: true, placement: null });
    expect(teams[0].players.map((p) => p.participantId)).toEqual([1, 2]);
    expect(teams[1].win).toBe(false);
  });

  it('groups Arena players by subteam, ordered by placement', () => {
    const arenaPlayer = (n: number, group: number, placement: number) =>
      player(n, {
        teamId: 0,
        subteamId: group,
        placement,
        win: placement <= 4,
      });
    const players = [
      arenaPlayer(1, 1, 3),
      arenaPlayer(2, 1, 3),
      arenaPlayer(3, 2, 1),
      arenaPlayer(4, 2, 1),
      arenaPlayer(5, 3, 8),
      arenaPlayer(6, 3, 8),
    ];

    const teams = groupIntoTeams(players);

    expect(teams.map((t) => [t.id, t.placement, t.win])).toEqual([
      [2, 1, true],
      [1, 3, true],
      [3, 8, false],
    ]);
    expect(teams[0].players.map((p) => p.participantId)).toEqual([3, 4]);
  });
});
