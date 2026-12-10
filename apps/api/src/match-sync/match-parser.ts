import type { Prisma } from '@repo/db';
import type { RiotMatch, RiotParticipant } from '../riot/riot.schemas';

// Bump whenever the columns derived from a match's payload change. Stored
// matches with an older version are rebuilt from their payload by the
// reparse job, without calling Riot.
export const PARSER_VERSION = 2;

// The payload lacks something every stored match needs.
export class MalformedMatchError extends Error {}

export type MatchColumns = {
  queueId: number;
  gameStartAt: Date;
  durationSec: number;
  patch: string | null;
  platformId: string | null;
  gameMode: string | null;
  mapId: number | null;
};

export type ParticipantRow = Prisma.MatchParticipantCreateManyInput;

export type ParsedMatch = {
  match: MatchColumns;
  participants: ParticipantRow[];
};

// Fields every player must have; a match missing any is not stored.
const CORE_FIELDS = [
  'participantId',
  'championId',
  'teamId',
  'win',
  'kills',
  'deaths',
  'assists',
] as const;

// Derives the match's columns and one row per player from a Riot payload.
export function parseMatch(matchId: string, data: RiotMatch): ParsedMatch {
  const { info } = data;
  const match: MatchColumns = {
    queueId: info.queueId,
    gameStartAt: new Date(info.gameStartTimestamp),
    durationSec: info.gameDuration,
    patch: patchOf(info.gameVersion),
    platformId: info.platformId ?? null,
    gameMode: info.gameMode ?? null,
    mapId: info.mapId ?? null,
  };

  const participants = info.participants.map((p, index) =>
    parseParticipant(matchId, match, p, index),
  );

  const ids = new Set(participants.map((p) => p.participantId));
  if (ids.size !== participants.length) {
    throw new MalformedMatchError('Two players share a participantId');
  }

  return { match, participants };
}

function parseParticipant(
  matchId: string,
  match: MatchColumns,
  p: RiotParticipant,
  index: number,
): ParticipantRow {
  for (const field of CORE_FIELDS) {
    if (p[field] === undefined) {
      throw new MalformedMatchError(`Player ${index + 1} is missing ${field}`);
    }
  }

  const styles = p.perks?.styles ?? [];

  return {
    matchId,
    participantId: p.participantId!,
    puuid: p.puuid,
    riotIdGameName: p.riotIdGameName || null,
    riotIdTagline: p.riotIdTagline || null,
    // 0 is a real icon.
    profileIconId: p.profileIcon ?? null,

    championId: p.championId!,
    championName: p.championName || null,
    teamId: p.teamId!,
    // Empty in modes without positions (ARAM, Arena).
    position: p.teamPosition || null,
    // Riot sends 0 for both outside Arena.
    subteamId: p.playerSubteamId || null,
    placement: p.placement || null,

    win: p.win!,
    remake: p.gameEndedInEarlySurrender ?? false,
    kills: p.kills!,
    deaths: p.deaths!,
    assists: p.assists!,

    champLevel: p.champLevel ?? null,
    cs:
      p.totalMinionsKilled === undefined && p.neutralMinionsKilled === undefined
        ? null
        : (p.totalMinionsKilled ?? 0) + (p.neutralMinionsKilled ?? 0),
    goldEarned: p.goldEarned ?? null,
    damageToChampions: p.totalDamageDealtToChampions ?? null,
    damageTaken: p.totalDamageTaken ?? null,
    visionScore: p.visionScore ?? null,
    items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6].map(
      (item) => item ?? 0,
    ),
    summonerSpells: [p.summoner1Id, p.summoner2Id].filter(
      (spell): spell is number => spell !== undefined,
    ),
    // Riot sends 0 in modes without runes (Arena).
    keystone: styles[0]?.selections?.[0]?.perk || null,
    primaryStyle: styles[0]?.style || null,
    secondaryStyle: styles[1]?.style || null,

    queueId: match.queueId,
    gameStartAt: match.gameStartAt,
  };
}

// "16.12.555.5000" -> "16.12"
function patchOf(gameVersion: string | undefined): string | null {
  return gameVersion ? gameVersion.split('.').slice(0, 2).join('.') : null;
}
