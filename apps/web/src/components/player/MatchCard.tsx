"use client";

import Link from "next/link";
import type { AccountDetails, MatchSummary } from "@repo/contracts";
import {
  formatDuration,
  formatNumber,
  formatRelativeTime,
  kdaRatio,
} from "@/lib/format";
import { queueName } from "@/lib/queues";
import { matchPath, toRiotIdSlug } from "@/lib/riot-id";
import {
  ChampionIcon,
  ItemRow,
  SpellsAndRunes,
  useChampionName,
} from "../game-icons";
import { MatchScoreboard } from "../match/MatchScoreboard";
import { Stat } from "../Stat";

// One game in the match list. Expanding it shows the player's figures and
// the full scoreboard.
export function MatchCard({
  match: m,
  account,
  now,
  expanded,
  onToggle,
}: {
  match: MatchSummary;
  account: AccountDetails;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const championName = useChampionName(m.championId);
  const tone = m.remake ? "neutral" : m.win ? "blue" : "red";
  const card = {
    blue: "border-blue-300 bg-blue-100 text-blue-950",
    red: "border-red-300 bg-red-100 text-red-950",
    neutral: "border-neutral-300 bg-neutral-100 text-neutral-900",
  }[tone];
  const muted = {
    blue: "text-blue-700",
    red: "text-red-700",
    neutral: "text-neutral-600",
  }[tone];
  const badge = {
    blue: "bg-blue-600 text-white",
    red: "bg-red-600 text-white",
    neutral: "bg-neutral-500 text-white",
  }[tone];

  return (
    <div className={`rounded-xl border p-4 ${card}`}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="grid w-full cursor-pointer grid-cols-1 gap-3 text-left md:grid-cols-12 md:items-center"
      >
        <div className="md:col-span-3">
          <div className={`text-xs ${muted}`}>
            {queueName(m.queueId, m.gameMode)}
          </div>
          <div className="text-sm font-medium">
            {formatDuration(m.durationSec)}
          </div>
          <div className={`mt-1 text-xs ${muted}`}>
            {formatRelativeTime(m.gameStartAt, now)}
          </div>
        </div>

        <div className="flex items-center gap-3 md:col-span-5">
          <div className="flex items-center gap-2">
            <ChampionIcon championId={m.championId} size={40} />
            <SpellsAndRunes
              summonerSpells={m.summonerSpells}
              keystone={m.keystone}
              secondaryStyle={m.secondaryStyle}
              size={19}
            />
            <span className="text-lg font-semibold">{championName}</span>
          </div>
          <div className="ml-4">
            <div className="text-xl font-bold tracking-tight">
              {m.kills} / {m.deaths} / {m.assists}
            </div>
            <div className={`text-sm ${muted}`}>
              {kdaRatio(m.kills, m.deaths, m.assists)} KDA
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 md:col-span-4 md:flex-col md:items-end md:justify-center">
          <div className="md:text-right">
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${badge}`}
            >
              {m.remake ? "Remake" : m.win ? "Victory" : "Defeat"}
            </span>
            <div className={`mt-2 text-xs ${muted}`}>
              {m.patch ? `Patch ${m.patch}` : "Patch Unknown"}
            </div>
          </div>
          <span
            aria-hidden
            className={`select-none text-lg leading-none transition-transform ${
              expanded ? "rotate-180" : ""
            } ${muted}`}
          >
            ▾
          </span>
        </div>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 border-t border-current/20 pt-3">
          <PlayerGameDetails match={m} />
          <MatchScoreboard
            matchId={m.matchId}
            highlight={{ accountId: account.id }}
          />
          <Link
            href={`${matchPath(m.matchId)}?player=${toRiotIdSlug(account)}`}
            className="inline-block text-sm font-medium underline-offset-2 hover:underline"
          >
            Open match page →
          </Link>
        </div>
      )}
    </div>
  );
}

// The player's own figures in a game: level, CS, gold, damage and items.
function PlayerGameDetails({ match }: { match: MatchSummary }) {
  const { cs, durationSec } = match;
  const csPerMin =
    cs !== null && typeof durationSec === "number" && durationSec > 0
      ? (cs / (durationSec / 60)).toFixed(1)
      : null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Level" value={formatNumber(match.champLevel)} />
        <Stat
          label="CS"
          value={
            csPerMin
              ? `${formatNumber(cs)} (${csPerMin}/min)`
              : formatNumber(cs)
          }
        />
        <Stat label="Gold" value={formatNumber(match.goldEarned)} />
        <Stat
          label="Damage to Champs"
          value={formatNumber(match.damageToChampions)}
        />
        <Stat label="Damage Taken" value={formatNumber(match.damageTaken)} />
      </div>

      <div>
        <div className="mb-1 text-xs text-neutral-600">Items</div>
        <ItemRow items={match.items} patch={match.patch} />
      </div>
    </div>
  );
}
