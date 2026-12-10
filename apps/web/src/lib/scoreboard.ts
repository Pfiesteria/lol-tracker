import type { MatchDetail, MatchPlayer, MatchTeam } from "@repo/contracts";
import { ordinal } from "./format";

// Which player to emphasise: a tracked account, or a Riot ID from the URL.
export type Highlight = {
  accountId?: string;
  riotId?: { gameName: string; tagLine: string };
};

export function isHighlighted(
  player: MatchPlayer,
  highlight: Highlight | undefined,
): boolean {
  if (!highlight) return false;
  if (highlight.accountId && player.accountId === highlight.accountId) {
    return true;
  }
  const id = highlight.riotId;
  return (
    !!id &&
    player.riotIdGameName?.toLowerCase() === id.gameName.toLowerCase() &&
    player.riotIdTagline?.toLowerCase() === id.tagLine.toLowerCase()
  );
}

// The highlighted player and their team, if they played in the match.
export function findHighlighted(
  match: MatchDetail,
  highlight: Highlight | undefined,
): { player: MatchPlayer; team: MatchTeam } | null {
  for (const team of match.teams) {
    const player = team.players.find((p) => isHighlighted(p, highlight));
    if (player) return { player, team };
  }
  return null;
}

// A team's kills and gold. Gold Riot didn't report counts as none.
export function teamTotals(team: MatchTeam): { kills: number; gold: number } {
  let kills = 0;
  let gold = 0;
  for (const p of team.players) {
    kills += p.kills;
    gold += p.goldEarned ?? 0;
  }
  return { kills, gold };
}

// The most damage any player did to champions; 0 when none was reported.
export function topDamage(match: MatchDetail): number {
  let top = 0;
  for (const team of match.teams) {
    for (const p of team.players) top = Math.max(top, p.damageToChampions ?? 0);
  }
  return top;
}

// A player's damage as a percentage of the match's top damage, for bars.
export function damageShare(damage: number | null, top: number): number {
  if (!damage || top <= 0) return 0;
  return Math.min(100, (damage / top) * 100);
}

// "Blue team" and "Red team"; in Arena, the group's placement.
export function teamTitle(team: MatchTeam, arena: boolean): string {
  if (arena) {
    return team.placement ? `${ordinal(team.placement)} place` : "Unplaced";
  }
  if (team.id === 100) return "Blue team";
  if (team.id === 200) return "Red team";
  return `Team ${team.id}`;
}
