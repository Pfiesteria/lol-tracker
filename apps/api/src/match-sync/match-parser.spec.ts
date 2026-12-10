import { MalformedMatchError, parseMatch } from './match-parser';
import {
  arenaGame,
  botGame,
  riotMatch,
  riotPlayer,
  summonersRiftGame,
} from './riot-match.fixtures';

describe('parseMatch', () => {
  describe("a Summoner's Rift game", () => {
    const { match, participants } = parseMatch('NA1_1', summonersRiftGame());

    it('derives the match columns', () => {
      expect(match).toEqual({
        queueId: 420,
        gameStartAt: new Date(1_700_000_000_000),
        durationSec: 1800,
        patch: '16.12',
        platformId: 'NA1',
        gameMode: 'CLASSIC',
        mapId: 11,
      });
    });

    it('stores every player, not just tracked ones', () => {
      expect(participants).toHaveLength(10);
      expect(participants.map((p) => p.participantId)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
    });

    it("maps a player's fields to columns", () => {
      expect(participants[0]).toEqual({
        matchId: 'NA1_1',
        participantId: 1,
        puuid: 'puuid-1',
        riotIdGameName: 'Player1',
        riotIdTagline: 'TAG',
        profileIconId: 1,
        championId: 101,
        championName: 'Champion1',
        teamId: 100,
        position: 'TOP',
        subteamId: null,
        placement: null,
        win: true,
        remake: false,
        kills: 1,
        deaths: 2,
        assists: 3,
        champLevel: 15,
        // Lane minions plus jungle monsters.
        cs: 160,
        goldEarned: 10_000,
        damageToChampions: 20_000,
        damageTaken: 18_000,
        visionScore: 25,
        items: [3006, 3031, 0, 0, 0, 0, 3340],
        summonerSpells: [4, 14],
        keystone: 8010,
        primaryStyle: 8000,
        secondaryStyle: 8400,
        queueId: 420,
        gameStartAt: new Date(1_700_000_000_000),
      });
    });
  });

  it('keeps Arena groups and placements, with no position or runes', () => {
    const { participants } = parseMatch('NA1_1', arenaGame());

    expect(participants).toHaveLength(18);
    expect(participants[17]).toMatchObject({
      subteamId: 6,
      placement: 6,
      win: false,
      position: null,
      keystone: null,
      primaryStyle: null,
      secondaryStyle: null,
      queueId: 1750,
    });
  });

  it('stores every bot even though they share a puuid', () => {
    const { participants } = parseMatch('NA1_1', botGame());

    const bots = participants.filter((p) => p.puuid === 'BOT');
    expect(bots).toHaveLength(5);
    expect(new Set(bots.map((p) => p.participantId)).size).toBe(5);
    // An empty tag becomes null rather than "".
    expect(bots[0].riotIdTagline).toBeNull();
  });

  it('flags a remake', () => {
    const { participants } = parseMatch(
      'NA1_1',
      riotMatch([riotPlayer(1, { gameEndedInEarlySurrender: true })]),
    );
    expect(participants[0].remake).toBe(true);
  });

  it('stores null for details Riot left out', () => {
    const { match, participants } = parseMatch(
      'NA1_1',
      riotMatch(
        [
          {
            puuid: 'p',
            participantId: 1,
            championId: 1,
            teamId: 100,
            win: true,
            kills: 0,
            deaths: 0,
            assists: 0,
          },
        ],
        { gameVersion: undefined, platformId: undefined },
      ),
    );

    expect(match.patch).toBeNull();
    expect(match.platformId).toBeNull();
    expect(participants[0]).toMatchObject({
      riotIdGameName: null,
      profileIconId: null,
      championName: null,
      position: null,
      remake: false,
      champLevel: null,
      cs: null,
      goldEarned: null,
      damageToChampions: null,
      visionScore: null,
      items: [0, 0, 0, 0, 0, 0, 0],
      summonerSpells: [],
      keystone: null,
      primaryStyle: null,
      secondaryStyle: null,
    });
  });

  it('keeps profile icon 0, which is a real icon', () => {
    const { participants } = parseMatch(
      'NA1_1',
      riotMatch([riotPlayer(1, { profileIcon: 0 })]),
    );

    expect(participants[0].profileIconId).toBe(0);
  });

  it('counts CS when only one of the minion figures is present', () => {
    const { participants } = parseMatch(
      'NA1_1',
      riotMatch([riotPlayer(1, { neutralMinionsKilled: undefined })]),
    );
    expect(participants[0].cs).toBe(150);
  });

  it.each([
    'participantId',
    'championId',
    'teamId',
    'win',
    'kills',
    'deaths',
    'assists',
  ] as const)('rejects a player without %s', (field) => {
    const game = riotMatch([
      riotPlayer(1),
      riotPlayer(2, { [field]: undefined }),
    ]);

    expect(() => parseMatch('NA1_1', game)).toThrow(MalformedMatchError);
    expect(() => parseMatch('NA1_1', game)).toThrow(
      `Player 2 is missing ${field}`,
    );
  });

  it('rejects two players in the same slot', () => {
    const game = riotMatch([riotPlayer(1), riotPlayer(1)]);
    expect(() => parseMatch('NA1_1', game)).toThrow(MalformedMatchError);
  });
});
