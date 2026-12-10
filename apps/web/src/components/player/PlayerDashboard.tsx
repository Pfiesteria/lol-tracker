"use client";

import { useEffect } from "react";
import type { AccountDetails } from "@repo/contracts";
import { useNow } from "@/hooks/useNow";
import { formatTimeAgo } from "@/lib/format";
import { addMyPlayer } from "@/lib/my-players";
import { useAccountSync, useStats } from "@/lib/queries";
import { regionLabel } from "@/lib/riot-id";
import { ErrorBanner } from "../ErrorBanner";
import { RefreshIcon } from "../icons";
import { PlayerAvatar } from "../PlayerAvatar";
import { ChampionTable } from "./ChampionTable";
import { MatchList } from "./MatchList";
import { SummaryCard } from "./SummaryCard";

// A tracked player's stats, champions and match history.
export function PlayerDashboard({ account }: { account: AccountDetails }) {
  const sync = useAccountSync(account);
  const stats = useStats(account.id);
  const now = useNow();

  // Opening a player's page puts them on this browser's home page.
  useEffect(() => addMyPlayer(account.id), [account.id]);

  return (
    <main className="mx-auto flex max-w-300 flex-col gap-5 px-6 pt-6 pb-10">
      <section className="flex flex-wrap items-center gap-x-5 gap-y-4 rounded-2xl border border-line bg-surface px-6 py-5">
        <PlayerAvatar
          name={account.gameName}
          profileIconId={account.profileIconId}
          size="lg"
        />
        <div className="flex min-w-0 flex-[1_1_15rem] flex-col gap-2">
          <h1 className="font-display text-[30px] leading-tight font-bold break-words">
            {account.gameName}{" "}
            <span className="text-xl font-medium text-rose">
              #{account.tagLine}
            </span>
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-rose">
            <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-semibold text-blush">
              {regionLabel(account.region)}
            </span>
            <span>
              {sync.syncing
                ? "Fetching new matches…"
                : account.lastSyncedAt
                  ? `Updated ${formatTimeAgo(account.lastSyncedAt, now)}`
                  : "Not synced yet"}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={sync.sync}
          disabled={sync.syncing}
          className="flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-plum px-4.5 font-semibold text-white hover:bg-plum-bright disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshIcon className={sync.syncing ? "animate-spin" : ""} />
          {sync.syncing ? "Syncing…" : "Sync recent matches"}
        </button>
      </section>

      <ErrorBanner message={sync.error} />

      {stats.isPending ? (
        <p className="text-rose">Loading…</p>
      ) : stats.isError ? (
        <ErrorBanner message={stats.error.message} />
      ) : (
        <div className="flex flex-wrap items-start gap-6">
          <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-5">
            <SummaryCard stats={stats.data} />
            <ChampionTable accountId={account.id} />
          </aside>
          <section
            aria-labelledby="match-history"
            className="flex min-w-0 flex-[999_1_560px] flex-col gap-2.5"
          >
            <MatchList account={account} now={now} />
          </section>
        </div>
      )}
    </main>
  );
}
