import { z } from 'zod';

// Runtime shapes of the Riot responses we depend on. Anything that doesn't
// match is rejected as a bad gateway response instead of being stored with
// placeholder values. Match payloads are loose objects so every field Riot
// sends is kept and stored as the match's `raw` JSON.

export const riotAccountSchema = z.object({
  puuid: z.string().min(1),
  gameName: z.string(),
  tagLine: z.string(),
});

export type RiotAccount = z.infer<typeof riotAccountSchema>;

export const matchIdsSchema = z.array(z.string());

// Lenient on purpose: only `puuid` is required here. The match parser
// (match-sync/match-parser.ts) decides which fields a stored player must have,
// so a payload Riot changes slightly is recorded as a failed match rather than
// rejected as a bad gateway response.
const optionalNumber = z.number().optional();
const optionalString = z.string().optional();

const riotPerksSchema = z.looseObject({
  styles: z
    .array(
      z.looseObject({
        style: optionalNumber,
        selections: z.array(z.looseObject({ perk: optionalNumber })).optional(),
      }),
    )
    .optional(),
});

export const riotParticipantSchema = z.looseObject({
  puuid: z.string(),
  participantId: optionalNumber,
  riotIdGameName: optionalString,
  riotIdTagline: optionalString,
  profileIcon: optionalNumber,
  championId: optionalNumber,
  championName: optionalString,
  teamId: optionalNumber,
  teamPosition: optionalString,
  playerSubteamId: optionalNumber,
  placement: optionalNumber,
  win: z.boolean().optional(),
  gameEndedInEarlySurrender: z.boolean().optional(),
  kills: optionalNumber,
  deaths: optionalNumber,
  assists: optionalNumber,
  champLevel: optionalNumber,
  totalMinionsKilled: optionalNumber,
  neutralMinionsKilled: optionalNumber,
  goldEarned: optionalNumber,
  totalDamageDealtToChampions: optionalNumber,
  totalDamageTaken: optionalNumber,
  visionScore: optionalNumber,
  item0: optionalNumber,
  item1: optionalNumber,
  item2: optionalNumber,
  item3: optionalNumber,
  item4: optionalNumber,
  item5: optionalNumber,
  item6: optionalNumber,
  summoner1Id: optionalNumber,
  summoner2Id: optionalNumber,
  perks: riotPerksSchema.optional(),
});

export type RiotParticipant = z.infer<typeof riotParticipantSchema>;

export const riotMatchSchema = z.looseObject({
  metadata: z.looseObject({ matchId: z.string() }).optional(),
  info: z.looseObject({
    gameStartTimestamp: z.number().positive(),
    gameDuration: z.number().nonnegative(),
    queueId: z.number().int(),
    gameVersion: z.string().optional(),
    platformId: z.string().optional(),
    gameMode: z.string().optional(),
    mapId: z.number().optional(),
    participants: z.array(riotParticipantSchema).min(1),
  }),
});

export type RiotMatch = z.infer<typeof riotMatchSchema>;
