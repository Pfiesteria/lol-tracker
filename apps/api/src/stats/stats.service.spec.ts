import { Test, TestingModule } from '@nestjs/testing';
import { StatsService } from './stats.service';
import { PrismaService } from '../prisma/prisma.service';

describe('StatsService', () => {
  let service: StatsService;
  let prisma: { matchParticipant: { groupBy: jest.Mock } };

  const target = { id: 'acc1', puuid: 'p' };

  // A row of the summary query: one result's games and K/D/A totals.
  const summaryRow = (
    win: boolean,
    games: number,
    kills: number,
    deaths: number,
    assists: number,
  ) => ({
    win,
    _count: { _all: games },
    _sum: { kills, deaths, assists },
  });

  beforeEach(async () => {
    prisma = { matchParticipant: { groupBy: jest.fn().mockResolvedValue([]) } };

    const module: TestingModule = await Test.createTestingModule({
      providers: [StatsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(StatsService);
  });

  describe('summary', () => {
    it("groups the player's games by result in one query", async () => {
      await service.summary(target);

      expect(prisma.matchParticipant.groupBy).toHaveBeenCalledWith({
        by: ['win'],
        where: { puuid: 'p' },
        _count: { _all: true },
        _sum: { kills: true, deaths: true, assists: true },
      });
    });

    it('computes win rate and average KDA', async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        summaryRow(true, 1, 10, 5, 5),
        summaryRow(false, 1, 0, 5, 5),
      ]);

      await expect(service.summary(target)).resolves.toEqual({
        accountId: 'acc1',
        totalGames: 2,
        wins: 1,
        losses: 1,
        winRatePercent: 50,
        // (avgKills + avgAssists) / avgDeaths = (5 + 5) / 5 = 2
        averages: { kills: 5, deaths: 5, assists: 5, kda: 2 },
      });
    });

    it('rounds to two decimals', async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        summaryRow(true, 2, 7, 3, 10),
        summaryRow(false, 1, 0, 4, 1),
      ]);

      const result = await service.summary(target);

      expect(result.winRatePercent).toBe(66.67);
      expect(result.averages).toEqual({
        kills: 2.33,
        deaths: 2.33,
        assists: 3.67,
        // (7 + 11) / 7
        kda: 2.57,
      });
    });

    it('falls back to kills plus assists when there are no deaths', async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        summaryRow(true, 1, 4, 0, 6),
      ]);

      const result = await service.summary(target);
      expect(result.averages.kda).toBe(10);
    });

    it('is all zeros for an account with no games', async () => {
      await expect(service.summary(target)).resolves.toEqual({
        accountId: 'acc1',
        totalGames: 0,
        wins: 0,
        losses: 0,
        winRatePercent: 0,
        averages: { kills: 0, deaths: 0, assists: 0, kda: 0 },
      });
    });
  });

  describe('records', () => {
    const recordRow = (puuid: string, win: boolean, games: number) => ({
      puuid,
      win,
      _count: { _all: games },
    });

    it("groups every player's games by player and result in one query", async () => {
      await service.records(['p1', 'p2']);

      expect(prisma.matchParticipant.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.matchParticipant.groupBy).toHaveBeenCalledWith({
        by: ['puuid', 'win'],
        where: { puuid: { in: ['p1', 'p2'] } },
        _count: { _all: true },
      });
    });

    it('computes each record, with zeros for a player without games', async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        recordRow('p1', true, 2),
        recordRow('p1', false, 1),
      ]);

      const records = await service.records(['p1', 'p2']);

      expect(records.get('p1')).toEqual({
        totalGames: 3,
        wins: 2,
        losses: 1,
        winRatePercent: 66.67,
      });
      expect(records.get('p2')).toEqual({
        totalGames: 0,
        wins: 0,
        losses: 0,
        winRatePercent: 0,
      });
    });

    it('makes no query for no players', async () => {
      await expect(service.records([])).resolves.toEqual(new Map());
      expect(prisma.matchParticipant.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('champions', () => {
    const championRow = (championId: number, win: boolean, games: number) => ({
      championId,
      win,
      _count: { _all: games },
    });

    it('groups by champion and result in one query', async () => {
      await service.champions(target);

      expect(prisma.matchParticipant.groupBy).toHaveBeenCalledWith({
        by: ['championId', 'win'],
        where: { puuid: 'p' },
        _count: { _all: true },
      });
    });

    it("merges each champion's wins and losses", async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        championRow(103, true, 2),
        championRow(103, false, 1),
        championRow(222, false, 1),
      ]);

      await expect(service.champions(target)).resolves.toEqual({
        accountId: 'acc1',
        champions: [
          {
            championId: 103,
            games: 3,
            wins: 2,
            losses: 1,
            winRatePercent: 66.67,
          },
          {
            championId: 222,
            games: 1,
            wins: 0,
            losses: 1,
            winRatePercent: 0,
          },
        ],
      });
    });

    it('orders by games, then wins, then champion ID', async () => {
      prisma.matchParticipant.groupBy.mockResolvedValue([
        championRow(5, false, 2),
        championRow(9, true, 1),
        championRow(9, false, 1),
        championRow(1, false, 2),
        championRow(7, true, 3),
      ]);

      const { champions } = await service.champions(target);

      expect(champions.map((c) => c.championId)).toEqual([7, 9, 1, 5]);
    });
  });
});
