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
    return <p className="text-sm text-rose">Loading scoreboard…</p>;
  }
  if (match.isError) {
    return <p className="text-sm text-blush">{match.error.message}</p>;
  }
  return <Scoreboard match={match.data} highlight={highlight} />;
}
