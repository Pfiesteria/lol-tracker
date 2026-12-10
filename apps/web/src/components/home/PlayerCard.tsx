"use client";

import Link from "next/link";
import type { MatchSummary, PlayerOverview } from "@repo/contracts";
import { countOf, formatPercent, formatRelativeTime } from "@/lib/format";
import { removeMyPlayers } from "@/lib/my-players";
import { resultOf } from "@/lib/results";
import { formatRiotId, playerPath, regionLabel } from "@/lib/riot-id";
import { useChampionName } from "../game-icons";
import { CloseIcon } from "../icons";
import { PlayerAvatar } from "../PlayerAvatar";
import { ResultChip } from "../ResultChip";

// One of this browser's players: their record and last game, linking to
// their page, with a button to take them off the list.
export function PlayerCard({
  player,
  now,
}: {
  player: PlayerOverview;
  now: number;
}) {
  const { account, totalGames, wins, losses, winRatePercent } = player;

  return (
    <div className="relative">
      <Link
        href={playerPath(account.region, account)}
        className="flex h-full flex-col gap-3.5 rounded-2xl border border-line bg-surface p-4.5 text-ink hover:border-plum hover:text-ink"
      >
        <span className="flex items-center gap-3 pr-9">
          <PlayerAvatar
            name={account.gameName}
            profileIconId={account.profileIconId}
            size="md"
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-base font-bold">
              {account.gameName}
              <span className="font-normal text-rose">#{account.tagLine}</span>
            </span>
            <span className="text-xs text-rose">
              {regionLabel(account.region)} · {countOf(totalGames, "game")}
            </span>
          </span>
        </span>

        <span className="flex items-baseline justify-between gap-2">
          <span
            className={`font-display text-[28px] leading-none font-bold ${
              winRatePercent >= 50 ? "text-blush" : "text-rose"
            }`}
          >
            {totalGames > 0 ? formatPercent(winRatePercent) : "–"}
          </span>
          <span className="text-[13px] text-rose">
            {wins}W {losses}L
          </span>
        </span>

        <span className="h-1.5 overflow-hidden rounded-full bg-deep">
          <span
            className="block h-full bg-blush"
            style={{ width: `${winRatePercent}%` }}
          />
        </span>

        <LastGame game={player.lastGame} now={now} />
      </Link>

      <button
        type="button"
        onClick={() => removeMyPlayers([account.id])}
        aria-label={`Remove ${formatRiotId(account)} from your players`}
        title="Remove from your players"
        className="absolute top-2 right-2 flex size-11 cursor-pointer items-center justify-center rounded-xl text-rose hover:bg-raised hover:text-ink"
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
}

function LastGame({ game, now }: { game: MatchSummary | null; now: number }) {
  const champion = useChampionName(game?.championId ?? 0);
  if (!game) {
    return <span className="text-xs text-rose">No games stored yet</span>;
  }
  return (
    <span className="flex items-center gap-2 text-xs text-rose">
      <ResultChip result={resultOf(game)} />
      <span className="truncate">
        {champion} · {formatRelativeTime(game.gameStartAt, now)}
      </span>
    </span>
  );
}
