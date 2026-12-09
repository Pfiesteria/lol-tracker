"use client";

import Link from "next/link";
import type { MatchDetail } from "@repo/contracts";
import { formatDuration } from "@/lib/format";
import { queueName } from "@/lib/queues";
import type { RiotId } from "@/lib/riot-id";
import { LocalTime } from "../LocalTime";
import { Scoreboard } from "./Scoreboard";

// The match page: what was played, and every player.
export function MatchView({
  match,
  player,
}: {
  match: MatchDetail;
  // The player whose game this was opened from, to highlight.
  player: RiotId | null;
}) {
  const remake = match.teams.some((t) => t.players.some((p) => p.remake));

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {queueName(match.queueId, match.gameMode)}
            {remake && (
              <span className="ml-2 rounded bg-neutral-200 px-2 py-0.5 align-middle text-xs font-medium text-neutral-700">
                Remake
              </span>
            )}
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            {match.gameStartAt ? (
              <LocalTime iso={match.gameStartAt} />
            ) : (
              "Unknown date"
            )}
            {" · "}
            {formatDuration(match.durationSec)}
            {match.patch ? ` · Patch ${match.patch}` : ""}
          </p>
        </div>
        <Link
          href="/"
          className="rounded-md border bg-blue-500 px-4 py-2 text-sm"
        >
          Return to Home
        </Link>
      </div>

      <Scoreboard
        match={match}
        highlight={player ? { riotId: player } : undefined}
      />
    </main>
  );
}
