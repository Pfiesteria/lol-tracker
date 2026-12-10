"use client";

import { useEffect, useMemo } from "react";
import type { Account } from "@repo/contracts";
import { useNow } from "@/hooks/useNow";
import { countOf } from "@/lib/format";
import { removeMyPlayers, useMyPlayers } from "@/lib/my-players";
import { usePlayersOverview } from "@/lib/queries";
import { ErrorBanner } from "../ErrorBanner";
import { EmptyHome } from "./EmptyHome";
import { LatestGames } from "./LatestGames";
import { PlayerCard } from "./PlayerCard";
import { TrackAnotherCard } from "./TrackAnotherCard";

// The home page: the players this browser has opened, and their latest
// games; or, before any, a form to track the first.
export function HomeView() {
  const ids = useMyPlayers();
  const overview = usePlayersOverview(ids ?? []);
  const now = useNow();

  // The answer for the current list, not one kept from before a removal.
  const data = overview.isPlaceholderData ? undefined : overview.data;

  // Forget players whose accounts no longer exist, e.g. after a reset.
  useEffect(() => {
    if (!ids || !data) return;
    const found = new Set(data.players.map((p) => p.account.id));
    const gone = ids.filter((id) => !found.has(id));
    if (gone.length > 0) removeMyPlayers(gone);
  }, [ids, data]);

  const players = overview.data?.players ?? [];
  const accounts = useMemo(
    () =>
      new Map<string, Account>(
        (overview.data?.players ?? []).map((p) => [p.account.id, p.account]),
      ),
    [overview.data],
  );

  return (
    <main className="mx-auto flex max-w-300 flex-col gap-9 px-6 pt-8 pb-12">
      {ids === null ? (
        // Rendering on the server: the browser's list isn't readable yet.
        <h1 className="font-display text-[30px] font-bold">Tracked players</h1>
      ) : ids.length === 0 ? (
        <EmptyHome now={now} />
      ) : (
        <>
          <section aria-labelledby="players" className="flex flex-col gap-4.5">
            <div>
              <h1 id="players" className="font-display text-[30px] font-bold">
                Tracked players
              </h1>
              <p className="mt-1 text-sm text-rose">
                {countOf(ids.length, "player")} · new games download in the
                background
              </p>
            </div>

            <ErrorBanner message={overview.error?.message ?? null} />

            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
              {overview.data
                ? players.map((player) => (
                    <PlayerCard
                      key={player.account.id}
                      player={player}
                      now={now}
                    />
                  ))
                : ids.map((id) => (
                    <div
                      key={id}
                      aria-hidden="true"
                      className="min-h-44 animate-pulse rounded-2xl border border-line bg-surface"
                    />
                  ))}
              <TrackAnotherCard />
            </div>
          </section>

          <LatestGames
            games={overview.data?.latestGames ?? []}
            accounts={accounts}
            now={now}
            loading={overview.isPending}
          />
        </>
      )}
    </main>
  );
}
