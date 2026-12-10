// Games for the e2e tests and the smoke-test seed, built from the parser's
// fixtures. The tracked player is player 1 of every game.
import { MatchIngestStatus } from '@repo/db';
import type { Prisma, PrismaClient } from '@repo/db';
import {
  arenaGame,
  botGame,
  riotMatch,
  riotPlayer,
  summonersRiftGame,
} from '../../src/match-sync/riot-match.fixtures';
import type { RiotMatch } from '../../src/riot/riot.schemas';

export const PLAYER = { puuid: 'puuid-1', gameName: 'Player1', tagLine: 'TAG' };

const HOUR_MS = 3_600_000;
const FIRST_GAME_AT = Date.parse('2026-12-01T12:00:00Z');

export type Game = RiotMatch & { metadata: { matchId: string } };

// The fixture game as match `matchId`, started `hour` hours after the first.
function game(matchId: string, match: RiotMatch, hour: number): Game {
  return {
    metadata: { ...match.metadata, matchId },
    info: { ...match.info, gameStartTimestamp: FIRST_GAME_AT + hour * HOUR_MS },
  };
}

const ids = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

// Three wins on champion 101, each 1/2/3: a ranked game, an Arena game (1st
// place) and a game against bots. Newest first, as Riot lists them.
export const recentGames = () => [
  game('NA1_1003', summonersRiftGame(), 3),
  game('NA1_1002', arenaGame(), 2),
  game('NA1_1001', botGame(), 1),
];

// Older than the recent games: a loss on champion 202.
export const olderGame = () =>
  game(
    'NA1_1000',
    riotMatch(
      ids(10).map((n) =>
        riotPlayer(n, {
          win: n > 5,
          ...(n === 1 ? { championId: 202, championName: 'Champion202' } : {}),
        }),
      ),
    ),
    0,
  );

// The tracked player's profile icon in the recent and older games (the
// fixtures give player n icon n), and the one they changed to before the
// newer game.
export const PLAYER_ICON = 1;
export const NEW_PLAYER_ICON = 29;

// Newer than the recent games: another win, with the new icon.
export const newerGame = () => {
  const match = game('NA1_1004', summonersRiftGame(), 4);
  const [player, ...others] = match.info.participants;
  match.info.participants = [
    { ...player, profileIcon: NEW_PLAYER_ICON },
    ...others,
  ];
  return match;
};

// Stores the tracked account and the recent and older games the way a parser
// upgrade leaves them: payload kept, nothing derived (parseVersion 0). The
// API's startup reparse job then builds them, without calling Riot.
export async function storeUnparsedGames(prisma: PrismaClient) {
  const account = await prisma.riotAccount.create({
    data: { ...PLAYER, region: 'americas' },
  });
  for (const match of [...recentGames(), olderGame()]) {
    await prisma.match.create({
      data: {
        id: match.metadata.matchId,
        status: MatchIngestStatus.INGESTED,
        raw: match as Prisma.InputJsonValue,
        parseVersion: 0,
      },
    });
  }
  return account;
}
