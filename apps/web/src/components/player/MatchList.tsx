"use client";

import { useState } from "react";
import type { AccountDetails } from "@repo/contracts";
import {
  flattenPages,
  mayHaveOlderGames,
  nextCursor,
} from "@/lib/match-history";
import { useLoadOlderMatches, useMatchHistory } from "@/lib/queries";
import { ErrorBanner } from "../ErrorBanner";
import { MatchCard } from "./MatchCard";

// The account's games, newest first, with Load more.
export function MatchList({
  account,
  now,
}: {
  account: AccountDetails;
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
  const loading = loadOlder.isPending || history.isFetchingNextPage;

  return (
    <>
      <div className="mb-0.5 flex items-baseline justify-between gap-2">
        <h2 id="match-history" className="font-display text-[17px] font-semibold">
          Match history
        </h2>
        <span className="text-xs text-rose">
          Showing {games.length} of {total}
        </span>
      </div>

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
        <p className="rounded-2xl border border-line bg-surface px-5 py-6 text-center text-rose">
          {history.isPending ? "Loading…" : "No games stored yet."}
        </p>
      )}

      {canLoadMore && (
        <button
          type="button"
          onClick={() => loadOlder.mutate(nextCursor(pages))}
          disabled={loading}
          className="mt-1.5 h-12 cursor-pointer rounded-xl border border-deep bg-surface font-semibold text-blush hover:border-plum hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Loading…" : "Load more matches"}
        </button>
      )}
    </>
  );
}
