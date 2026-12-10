import type { PlayerGameStats } from "@repo/contracts";
import { formatNumber } from "@/lib/format";
import { ItemRow } from "../game-icons";
import { Stat } from "../Stat";

// One player's figures in a game, and their items.
export function GameDetails({
  stats,
  durationSec,
  patch,
}: {
  stats: PlayerGameStats;
  durationSec: number | null;
  patch: string | null;
}) {
  const csPerMin =
    stats.cs !== null && durationSec ? (stats.cs / (durationSec / 60)).toFixed(1) : null;

  return (
    <div className="flex flex-col gap-3.5">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
        <Stat label="Level" value={formatNumber(stats.champLevel)} />
        <Stat
          label="CS"
          value={formatNumber(stats.cs)}
          detail={csPerMin ? `${csPerMin} / min` : undefined}
        />
        <Stat label="Gold" value={formatNumber(stats.goldEarned)} />
        <Stat
          label="Champion damage"
          value={formatNumber(stats.damageToChampions)}
          accent
        />
        <Stat label="Damage taken" value={formatNumber(stats.damageTaken)} />
      </dl>
      <div className="flex items-center gap-3">
        <span className="text-xs text-rose">Items</span>
        <ItemRow items={stats.items} patch={patch} size={32} />
      </div>
    </div>
  );
}
