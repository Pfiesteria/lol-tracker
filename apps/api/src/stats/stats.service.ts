import { Injectable } from '@nestjs/common';
import type {
  AccountStats,
  ChampionStats,
  ChampionsResponse,
  PlayerRecord,
} from '@repo/contracts';
import { PrismaService } from '../prisma/prisma.service';

// The account a stats query is for.
export type StatsTarget = { id: string; puuid: string };

// Two decimal places.
const round = (n: number) => Math.round(n * 100) / 100;

// An account's win/loss and K/D/A figures over every stored game it played.
// Postgres does the counting; each method is a single grouped query.
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary({ id, puuid }: StatsTarget): Promise<AccountStats> {
    // At most two rows: wins and losses.
    const groups = await this.prisma.matchParticipant.groupBy({
      by: ['win'],
      where: { puuid },
      _count: { _all: true },
      _sum: { kills: true, deaths: true, assists: true },
    });

    let totalGames = 0;
    let wins = 0;
    let kills = 0;
    let deaths = 0;
    let assists = 0;
    for (const g of groups) {
      totalGames += g._count._all;
      if (g.win) wins += g._count._all;
      kills += g._sum.kills ?? 0;
      deaths += g._sum.deaths ?? 0;
      assists += g._sum.assists ?? 0;
    }

    const avgKills = totalGames ? kills / totalGames : 0;
    const avgDeaths = totalGames ? deaths / totalGames : 0;
    const avgAssists = totalGames ? assists / totalGames : 0;

    return {
      accountId: id,
      totalGames,
      wins,
      losses: totalGames - wins,
      winRatePercent: totalGames ? round((wins / totalGames) * 100) : 0,
      averages: {
        kills: round(avgKills),
        deaths: round(avgDeaths),
        assists: round(avgAssists),
        // With no deaths, KDA is kills plus assists.
        kda: round(
          avgDeaths === 0
            ? avgKills + avgAssists
            : (avgKills + avgAssists) / avgDeaths,
        ),
      },
    };
  }

  // Several players' records, keyed by puuid, in one grouped query. Players
  // without games get a record of zeros.
  async records(puuids: string[]): Promise<Map<string, PlayerRecord>> {
    const counts = new Map(puuids.map((p) => [p, { games: 0, wins: 0 }]));

    if (puuids.length > 0) {
      // At most two rows per player: wins and losses.
      const groups = await this.prisma.matchParticipant.groupBy({
        by: ['puuid', 'win'],
        where: { puuid: { in: puuids } },
        _count: { _all: true },
      });
      for (const g of groups) {
        const c = counts.get(g.puuid);
        if (!c) continue;
        c.games += g._count._all;
        if (g.win) c.wins += g._count._all;
      }
    }

    return new Map(
      [...counts].map(([puuid, { games, wins }]) => [
        puuid,
        {
          totalGames: games,
          wins,
          losses: games - wins,
          winRatePercent: games ? round((wins / games) * 100) : 0,
        },
      ]),
    );
  }

  // Games and wins per champion, most played first.
  async champions({ id, puuid }: StatsTarget): Promise<ChampionsResponse> {
    // One row per champion and result.
    const groups = await this.prisma.matchParticipant.groupBy({
      by: ['championId', 'win'],
      where: { puuid },
      _count: { _all: true },
    });

    const byChampion = new Map<number, { games: number; wins: number }>();
    for (const g of groups) {
      const champion = byChampion.get(g.championId) ?? { games: 0, wins: 0 };
      champion.games += g._count._all;
      if (g.win) champion.wins += g._count._all;
      byChampion.set(g.championId, champion);
    }

    const champions: ChampionStats[] = [...byChampion]
      .map(([championId, { games, wins }]) => ({
        championId,
        games,
        wins,
        losses: games - wins,
        winRatePercent: Math.round((wins / games) * 10000) / 100,
      }))
      // Ties: more wins first, then by champion ID, so the order is stable.
      .sort(
        (a, b) =>
          b.games - a.games || b.wins - a.wins || a.championId - b.championId,
      );

    return { accountId: id, champions };
  }
}
