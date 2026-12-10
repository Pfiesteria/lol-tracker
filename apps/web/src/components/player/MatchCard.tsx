"use client";

import Link from "next/link";
import type { AccountDetails, MatchSummary } from "@repo/contracts";
import {
  formatDuration,
  formatNumber,
  formatRelativeTime,
  kdaRatio,
  ordinal,
} from "@/lib/format";
import { queueName } from "@/lib/queues";
import { RESULT_LABEL, resultOf } from "@/lib/results";
import { matchPath, toRiotIdSlug } from "@/lib/riot-id";
import {
  ChampionIcon,
  ItemRow,
  SpellsAndRunes,
  useChampionName,
} from "../game-icons";
import { ChevronDownIcon } from "../icons";
import { GameDetails } from "../match/GameDetails";
import { MatchScoreboard } from "../match/MatchScoreboard";

// A win is lighter than a loss; a remake is dashed.
const TONES = {
  win: {
    card: "border-win-line bg-win",
    result: "text-blush",
    chevron: "border-win-line text-blush",
  },
  loss: {
    card: "border-loss-line bg-loss",
    result: "text-rose",
    chevron: "border-loss-line text-rose",
  },
  remake: {
    card: "border-dashed border-line bg-remake",
    result: "text-remake-ink",
    chevron: "border-line text-rose",
  },
};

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
  const result = resultOf(m);
  const tone = TONES[result];
  const kda = kdaRatio(m.kills, m.deaths, m.assists);
  const csPerMin =
    m.cs !== null && m.durationSec ? (m.cs / (m.durationSec / 60)).toFixed(1) : null;

  return (
    <article className={`rounded-xl border ${tone.card}`}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full cursor-pointer flex-wrap items-center gap-x-3.5 gap-y-3 px-4 py-3 text-left"
      >
        <span className="flex w-31 flex-col gap-0.5">
          <span className={`text-[13px] font-bold ${tone.result}`}>
            {RESULT_LABEL[result]}
          </span>
          <span className="text-xs text-blush">
            {queueName(m.queueId, m.gameMode)}
          </span>
          <span className="text-xs text-rose">
            {formatDuration(m.durationSec)} ·{" "}
            {formatRelativeTime(m.gameStartAt, now)}
          </span>
        </span>

        <span className="flex w-44 items-center gap-2">
          <ChampionIcon championId={m.championId} size={48} />
          <SpellsAndRunes
            summonerSpells={m.summonerSpells}
            keystone={m.keystone}
            secondaryStyle={m.secondaryStyle}
            size={22}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[15px] font-semibold">
              {championName}
            </span>
            {m.champLevel !== null && (
              <span className="text-xs text-rose">Level {m.champLevel}</span>
            )}
          </span>
        </span>

        <span className="flex w-25 flex-col gap-0.5">
          <span className="font-display text-lg font-semibold whitespace-nowrap">
            {m.kills} / {m.deaths} / {m.assists}
          </span>
          <span
            className={`text-xs ${
              Number(kda) >= 4 ? "font-semibold text-blush" : "text-rose"
            }`}
          >
            {kda} KDA
          </span>
        </span>

        <span className="flex w-18 flex-col gap-0.5">
          {m.placement !== null ? (
            <>
              <span className="text-sm">{ordinal(m.placement)} place</span>
              <span className="text-xs text-rose">Arena</span>
            </>
          ) : (
            <>
              <span className="text-sm">{formatNumber(m.cs)} CS</span>
              {csPerMin && (
                <span className="text-xs text-rose">{csPerMin} / min</span>
              )}
            </>
          )}
        </span>

        <ItemRow items={m.items} patch={m.patch} size={22} />

        <span
          aria-hidden="true"
          className={`ml-auto flex size-11 flex-none items-center justify-center rounded-xl border ${tone.chevron}`}
        >
          <ChevronDownIcon
            className={`transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {expanded && (
        <div className="flex flex-col gap-4 border-t border-white/10 px-4 pt-4 pb-4">
          <GameDetails stats={m} durationSec={m.durationSec} patch={m.patch} />
          <MatchScoreboard
            matchId={m.matchId}
            highlight={{ accountId: account.id }}
          />
          <Link
            href={`${matchPath(m.matchId)}?player=${toRiotIdSlug(account)}`}
            className="self-start text-sm font-semibold underline-offset-2 hover:underline"
          >
            Open match page →
          </Link>
        </div>
      )}
    </article>
  );
}
