import { Injectable, NotFoundException } from '@nestjs/common';
import { MatchIngestStatus } from '@repo/db';
import type { Prisma } from '@repo/db';
import type {
  MatchDetail,
  MatchesPage,
  MatchPlayer,
  MatchTeam,
} from '@repo/contracts';
import { PrismaService } from '../prisma/prisma.service';

export type MatchesPageQuery = {
  limit: number;
  offset?: number;
  // Only games that started before this time.
  before?: Date;
};

// The columns of a player's game that the contracts' PlayerGameStats holds,
// under the same names.
const PLAYER_GAME_STATS = {
  championId: true,
  championName: true,
  position: true,
  win: true,
  remake: true,
  kills: true,
  deaths: true,
  assists: true,
  champLevel: true,
  cs: true,
  goldEarned: true,
  damageToChampions: true,
  damageTaken: true,
  visionScore: true,
  items: true,
  summonerSpells: true,
  keystone: true,
  primaryStyle: true,
  secondaryStyle: true,
} satisfies Prisma.MatchParticipantSelect;

// Reads stored matches: one account's games, or every player of one game.
@Injectable()
export class MatchesService {
  constructor(private readonly prisma: PrismaService) {}

  // A page of the account's games, newest first, with its own numbers in
  // each. `total` counts all its stored games, whatever the page.
  async page(
    { id, puuid }: { id: string; puuid: string },
    { limit, offset = 0, before }: MatchesPageQuery,
  ): Promise<MatchesPage> {
    const [total, rows] = await Promise.all([
      this.prisma.matchParticipant.count({ where: { puuid } }),
      this.prisma.matchParticipant.findMany({
        where: { puuid, ...(before ? { gameStartAt: { lt: before } } : {}) },
        select: {
          ...PLAYER_GAME_STATS,
          matchId: true,
          queueId: true,
          gameStartAt: true,
          match: {
            select: { durationSec: true, patch: true, gameMode: true },
          },
        },
        // Served by the (puuid, gameStartAt) index; the match ID only breaks
        // ties, so paging is stable.
        orderBy: [{ gameStartAt: 'desc' }, { matchId: 'desc' }],
        take: limit,
        skip: offset,
      }),
    ]);

    return {
      accountId: id,
      total,
      matches: rows.map(({ match, gameStartAt, ...row }) => ({
        ...row,
        gameStartAt: gameStartAt.toISOString(),
        durationSec: match.durationSec,
        patch: match.patch,
        gameMode: match.gameMode,
      })),
    };
  }

  // A stored match with every player, grouped into teams (or Arena groups).
  async getMatch(matchId: string): Promise<MatchDetail> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: {
        status: true,
        queueId: true,
        gameMode: true,
        mapId: true,
        platformId: true,
        gameStartAt: true,
        durationSec: true,
        patch: true,
        participants: {
          select: {
            ...PLAYER_GAME_STATS,
            participantId: true,
            puuid: true,
            riotIdGameName: true,
            riotIdTagline: true,
            teamId: true,
            subteamId: true,
            placement: true,
          },
          orderBy: { participantId: 'asc' },
        },
      },
    });

    if (!match || match.status !== MatchIngestStatus.INGESTED) {
      throw new NotFoundException('Match not found');
    }

    // Which players are tracked accounts.
    const tracked = await this.prisma.riotAccount.findMany({
      where: { puuid: { in: match.participants.map((p) => p.puuid) } },
      select: { id: true, puuid: true },
    });
    const accountByPuuid = new Map(tracked.map((a) => [a.puuid, a.id]));

    const players: MatchPlayer[] = match.participants.map((p) => ({
      ...p,
      accountId: accountByPuuid.get(p.puuid) ?? null,
    }));

    return {
      matchId,
      queueId: match.queueId,
      gameMode: match.gameMode,
      mapId: match.mapId,
      platformId: match.platformId,
      gameStartAt: match.gameStartAt?.toISOString() ?? null,
      durationSec: match.durationSec,
      patch: match.patch,
      teams: groupIntoTeams(players),
    };
  }
}

// Teams 100 and 200 in order; in Arena, groups (pairs or trios) by final
// placement.
export function groupIntoTeams(players: MatchPlayer[]): MatchTeam[] {
  const arena = players.some((p) => p.subteamId !== null);

  const byId = new Map<number, MatchPlayer[]>();
  for (const p of players) {
    const id = arena ? (p.subteamId ?? 0) : p.teamId;
    byId.set(id, [...(byId.get(id) ?? []), p]);
  }

  const teams: MatchTeam[] = [...byId].map(([id, members]) => ({
    id,
    win: members.some((p) => p.win),
    placement: arena ? (members[0].placement ?? null) : null,
    players: members,
  }));

  return teams.sort(
    (a, b) =>
      (a.placement ?? Infinity) - (b.placement ?? Infinity) || a.id - b.id,
  );
}
