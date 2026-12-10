// Riot match payloads for tests, shaped like real ones: a Summoner's Rift
// game, an Arena game (18 players in 6 trios) and a game against bots, whose
// players all share the puuid "BOT". Test-only; excluded from the build.
import type { RiotMatch, RiotParticipant } from '../riot/riot.schemas';

const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

// Player `n` (1-based) of a 10-player game; team 100 wins.
export function riotPlayer(
  n: number,
  overrides: Partial<RiotParticipant> = {},
): RiotParticipant {
  return {
    participantId: n,
    puuid: `puuid-${n}`,
    riotIdGameName: `Player${n}`,
    riotIdTagline: 'TAG',
    profileIcon: n,
    championId: 100 + n,
    championName: `Champion${n}`,
    teamId: n <= 5 ? 100 : 200,
    teamPosition: POSITIONS[(n - 1) % 5],
    // Riot sends 0 for both outside Arena.
    playerSubteamId: 0,
    placement: 0,
    win: n <= 5,
    gameEndedInEarlySurrender: false,
    kills: n,
    deaths: 2,
    assists: 3,
    champLevel: 15,
    totalMinionsKilled: 150,
    neutralMinionsKilled: 10,
    goldEarned: 10_000,
    totalDamageDealtToChampions: 20_000,
    totalDamageTaken: 18_000,
    visionScore: 25,
    item0: 3006,
    item1: 3031,
    item2: 0,
    item3: 0,
    item4: 0,
    item5: 0,
    item6: 3340,
    summoner1Id: 4,
    summoner2Id: 14,
    perks: {
      styles: [
        { style: 8000, selections: [{ perk: 8010 }, { perk: 9111 }] },
        { style: 8400, selections: [{ perk: 8473 }] },
      ],
    },
    ...overrides,
  };
}

export function riotMatch(
  participants: RiotParticipant[],
  info: Partial<Omit<RiotMatch['info'], 'participants'>> = {},
): RiotMatch {
  return {
    metadata: { matchId: 'NA1_1' },
    info: {
      gameStartTimestamp: 1_700_000_000_000,
      gameDuration: 1800,
      queueId: 420,
      gameVersion: '16.12.555.5000',
      platformId: 'NA1',
      gameMode: 'CLASSIC',
      mapId: 11,
      participants,
      ...info,
    },
  };
}

const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

export function summonersRiftGame(): RiotMatch {
  return riotMatch(range(10).map((n) => riotPlayer(n)));
}

// 18 players in 6 trios; trio k finishes in place k, and places 1-3 win.
// There are no runes in Arena: Riot sends 0 for them.
export function arenaGame(): RiotMatch {
  const noRunes = { styles: [{ style: 0, selections: [{ perk: 0 }] }] };
  return riotMatch(
    range(18).map((n) => {
      const trio = Math.ceil(n / 3);
      return riotPlayer(n, {
        teamId: 0,
        teamPosition: '',
        playerSubteamId: trio,
        placement: trio,
        win: trio <= 3,
        perks: noRunes,
      });
    }),
    { queueId: 1750, gameMode: 'CHERRY', mapId: 30 },
  );
}

// Five people against five bots.
export function botGame(): RiotMatch {
  return riotMatch(
    range(10).map((n) =>
      n <= 5
        ? riotPlayer(n)
        : riotPlayer(n, { puuid: 'BOT', riotIdTagline: '' }),
    ),
    { queueId: 890 },
  );
}
