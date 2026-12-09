"use client";

import Link from "next/link";
import type { AccountDetails } from "@repo/contracts";
import { useNow } from "@/hooks/useNow";
import { formatTimeAgo, toPossessive } from "@/lib/format";
import { useAccountSync, useStats } from "@/lib/queries";
import { ErrorBanner } from "../ErrorBanner";
import { ChampionTable } from "./ChampionTable";
import { MatchList } from "./MatchList";

// A tracked player's stats, champions and match history.
export function PlayerDashboard({ account }: { account: AccountDetails }) {
  const sync = useAccountSync(account);
  const stats = useStats(account.id);
  const now = useNow();

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          {toPossessive(account.gameName)} stats
          <span className="ml-2 text-base font-normal text-neutral-500">
            #{account.tagLine}
          </span>
        </h1>
        <div className="flex items-center gap-2">
          <span className="text-xs text-neutral-600">
            {sync.syncing
              ? "Fetching new matches…"
              : account.lastSyncedAt
                ? `Updated ${formatTimeAgo(account.lastSyncedAt, now)}`
                : "Not synced yet"}
          </span>
          <Link
            href="/"
            className="rounded-md border bg-blue-500 px-4 py-2 text-sm"
          >
            Return to Home
          </Link>
          <button
            onClick={sync.sync}
            disabled={sync.syncing}
            className="cursor-pointer rounded-md border bg-blue-500 px-4 py-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sync.syncing ? "Syncing..." : "Sync Recent Matches"}
          </button>
        </div>
      </div>

      <ErrorBanner message={sync.error} />

      {stats.isPending ? (
        <div className="text-sm text-neutral-600">Loading…</div>
      ) : stats.isError ? (
        <ErrorBanner message={stats.error.message} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <section className="rounded-xl border p-4 lg:col-span-4">
            <ChampionTable accountId={account.id} />
          </section>
          <section className="rounded-xl border p-4 lg:col-span-8">
            <MatchList account={account} stats={stats.data} now={now} />
          </section>
        </div>
      )}
    </main>
  );
}
