import { describe, expect, it } from "vitest";
import type { MatchDetail, MatchPlayer, MatchTeam } from "@repo/contracts";
import {
  damageShare,
  findHighlighted,
  teamTitle,
  teamTotals,
  topDamage,
} from "./scoreboard";

const player = (
  participantId: number,
  overrides: Partial<MatchPlayer> = {},
): MatchPlayer =>
  ({
    participantId,
    puuid: `puuid-${participantId}`,
    riotIdGameName: `Player${participantId}`,
    riotIdTagline: "TAG",
    accountId: null,
    kills: 2,
    deaths: 1,
    assists: 3,
    goldEarned: 10_000,
    damageToChampions: 20_000,
    ...overrides,
  }) as MatchPlayer;

const team = (
  id: number,
  players: MatchPlayer[],
  placement: number | null = null,
): MatchTeam => ({ id, win: id === 100, placement, players });

const match = (teams: MatchTeam[]) => ({ teams }) as MatchDetail;

describe("scoreboard", () => {
  it("adds up a team's kills and gold, counting missing gold as none", () => {
    const t = team(100, [
      player(1, { kills: 5, goldEarned: 12_000 }),
      player(2, { kills: 1, goldEarned: null }),
    ]);
    expect(teamTotals(t)).toEqual({ kills: 6, gold: 12_000 });
  });

  it("finds the match's top damage and each player's share of it", () => {
    const m = match([
      team(100, [player(1, { damageToChampions: 31_250 })]),
      team(200, [player(6, { damageToChampions: null })]),
    ]);
    const top = topDamage(m);
    expect(top).toBe(31_250);
    expect(damageShare(31_250, top)).toBe(100);
    expect(damageShare(15_625, top)).toBe(50);
    expect(damageShare(null, top)).toBe(0);
    expect(damageShare(500, 0)).toBe(0);
  });

  it("finds the highlighted player by account or by Riot ID in any case", () => {
    const tracked = player(7, { accountId: "acc7" });
    const m = match([
      team(100, [player(1), player(2)]),
      team(200, [player(6), tracked]),
    ]);

    expect(findHighlighted(m, { accountId: "acc7" })?.player).toBe(tracked);
    const byName = findHighlighted(m, {
      riotId: { gameName: "player2", tagLine: "tag" },
    });
    expect(byName?.player.participantId).toBe(2);
    expect(byName?.team.id).toBe(100);
    expect(findHighlighted(m, { accountId: "nobody" })).toBeNull();
    expect(findHighlighted(m, undefined)).toBeNull();
  });

  it("names teams, and Arena groups by placement", () => {
    expect(teamTitle(team(100, []), false)).toBe("Blue team");
    expect(teamTitle(team(200, []), false)).toBe("Red team");
    expect(teamTitle(team(3, [], 2), true)).toBe("2nd place");
    expect(teamTitle(team(4, [], null), true)).toBe("Unplaced");
  });
});
