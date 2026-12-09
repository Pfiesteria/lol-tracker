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

// Only `puuid` is required for every participant: stats are checked when a
// participant's row is written, which only happens for tracked accounts.
export const riotParticipantSchema = z.looseObject({
  puuid: z.string(),
  championId: z.number().optional(),
  teamId: z.number().optional(),
  win: z.boolean().optional(),
  kills: z.number().optional(),
  deaths: z.number().optional(),
  assists: z.number().optional(),
  lane: z.string().optional(),
  role: z.string().optional(),
});

export type RiotParticipant = z.infer<typeof riotParticipantSchema>;

export const riotMatchSchema = z.looseObject({
  metadata: z.looseObject({ matchId: z.string() }).optional(),
  info: z.looseObject({
    gameStartTimestamp: z.number().positive(),
    gameDuration: z.number().nonnegative(),
    queueId: z.number().int(),
    gameVersion: z.string().optional(),
    participants: z.array(riotParticipantSchema).min(1),
  }),
});

export type RiotMatch = z.infer<typeof riotMatchSchema>;
