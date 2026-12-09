"use client";

import { useMatch } from "@/lib/queries";
import { Scoreboard, type Highlight } from "./Scoreboard";

// Loads a match and shows its scoreboard.
export function MatchScoreboard({
  matchId,
  highlight,
}: {
  matchId: string;
  highlight?: Highlight;
}) {
  const match = useMatch(matchId);

  if (match.isPending) {
    return <div className="text-sm">Loading scoreboard…</div>;
  }
  if (match.isError) {
    return <div className="text-sm">{match.error.message}</div>;
  }
  return <Scoreboard match={match.data} highlight={highlight} />;
}
