"use client";

import { useState } from "react";
import type { AccountDetails, AccountStats } from "@repo/contracts";
import {
  flattenPages,
  mayHaveOlderGames,
  nextCursor,
} from "@/lib/match-history";
import { useLoadOlderMatches, useMatchHistory } from "@/lib/queries";
import { ErrorBanner } from "../ErrorBanner";
import { Stat } from "../Stat";
import { MatchCard } from "./MatchCard";

// The account's overall figures and its games, newest first, with Load more.
export function MatchList({
  account,
  stats,
  now,
}: {
  account: AccountDetails;
  stats: AccountStats;
  now: number;
}) {
  const history = useMatchHistory(account.id);
  const loadOlder = useLoadOlderMatches(account.id, history.fetchNextPage);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);

  const pages = history.data?.pages ?? [];
  const games = flattenPages(pages);
  // The latest page read knows the current total.
  const total = pages.at(-1)?.total ?? games.length;
  const canLoadMore = mayHaveOlderGames(pages[0], loadOlder.data);

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-medium">Recent Matches</h2>
        <div className="text-xs text-neutral-600">
          Showing {games.length} of {total} {total === 1 ? "match" : "matches"}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Win Rate" value={`${stats.winRatePercent}%`} />
        <Stat
          label="K / D / A"
          value={`${stats.averages.kills} / ${stats.averages.deaths} / ${stats.averages.assists}`}
        />
        <Stat label="KDA" value={`${stats.averages.kda}`} />
        <Stat label="Record" value={`${stats.wins}-${stats.losses}`} />
      </div>

      <div className="mt-4 space-y-3">
        <ErrorBanner
          message={history.error?.message ?? loadOlder.error?.message ?? null}
        />

        {games.map((match) => (
          <MatchCard
            key={match.matchId}
            match={match}
            account={account}
            now={now}
            expanded={expandedMatchId === match.matchId}
            onToggle={() =>
              setExpandedMatchId((current) =>
                current === match.matchId ? null : match.matchId,
              )
            }
          />
        ))}

        {games.length === 0 && (
          <div className="text-sm text-neutral-600">
            {history.isPending ? "Loading…" : "No recent matches available."}
          </div>
        )}
      </div>

      {canLoadMore && (
        <div className="mt-4 flex justify-center">
          <button
            onClick={() => loadOlder.mutate(nextCursor(pages))}
            disabled={loadOlder.isPending || history.isFetchingNextPage}
            className="cursor-pointer rounded-md border bg-blue-500 px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadOlder.isPending || history.isFetchingNextPage
              ? "Loading..."
              : "Load more"}
          </button>
        </div>
      )}
    </>
  );
}
