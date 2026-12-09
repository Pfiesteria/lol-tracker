import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MatchView } from "@/components/match/MatchView";
import { queueName } from "@/lib/queues";
import { parseRiotIdSlug } from "@/lib/riot-id";
import { serverApi } from "@/lib/server-api";

type Props = {
  params: Promise<{ matchId: string }>;
  // `player`: the Riot ID (as in player URLs) of the player to highlight.
  searchParams: Promise<{ player?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { matchId } = await params;
  const match = await serverApi.getMatch(matchId);
  return {
    title: match
      ? `${queueName(match.queueId, match.gameMode)} · ${match.matchId} · LoL Tracker`
      : "Match not found · LoL Tracker",
  };
}

// /matches/<matchId>: a stored match with every player. Rendered on the
// server, so a shared link shows the scoreboard straight away.
export default async function MatchPage({ params, searchParams }: Props) {
  const { matchId } = await params;
  const match = await serverApi.getMatch(matchId);
  if (!match) notFound();

  const { player } = await searchParams;
  const highlight = typeof player === "string" ? parseRiotIdSlug(player) : null;

  return <MatchView match={match} player={highlight} />;
}
