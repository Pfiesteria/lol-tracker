import type { AccountStats } from "@repo/contracts";
import { countOf, formatAverage, formatPercent } from "@/lib/format";

// The player's record over every stored game: a win-rate ring, then the
// figures beside it.
export function SummaryCard({ stats }: { stats: AccountStats }) {
  const { totalGames, wins, losses, winRatePercent, averages } = stats;

  return (
    <section
      aria-labelledby="summary"
      className="rounded-2xl border border-line bg-surface p-5"
    >
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <h2 id="summary" className="font-display text-[17px] font-semibold">
          Summary
        </h2>
        <span className="text-xs text-rose">
          {countOf(totalGames, "game")}
        </span>
      </div>
      <div className="flex items-center gap-5">
        <WinRateRing percent={winRatePercent} wins={wins} losses={losses} />
        <dl className="flex min-w-0 flex-col gap-2.5">
          <div>
            <dt className="text-xs text-rose">Record</dt>
            <dd className="mt-0.5 text-[15px] font-semibold">
              {wins}W <span className="text-rose">{losses}L</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-rose">KDA</dt>
            <dd className="mt-0.5 text-[15px] font-semibold text-blush">
              {averages.kda.toFixed(2)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-rose">Avg K / D / A</dt>
            <dd className="mt-0.5 text-[15px] font-semibold">
              {formatAverage(averages.kills)} / {formatAverage(averages.deaths)}{" "}
              / {formatAverage(averages.assists)}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

const RADIUS = 50;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function WinRateRing({
  percent,
  wins,
  losses,
}: {
  percent: number;
  wins: number;
  losses: number;
}) {
  const arc = (Math.min(100, Math.max(0, percent)) / 100) * CIRCUMFERENCE;
  return (
    <div className="relative size-30 flex-none">
      <svg
        width="120"
        height="120"
        viewBox="0 0 120 120"
        role="img"
        aria-label={`Win rate ${formatPercent(percent)}: ${countOf(wins, "win")}, ${countOf(losses, "loss", "losses")}`}
      >
        <circle
          cx="60"
          cy="60"
          r={RADIUS}
          fill="none"
          strokeWidth="12"
          className="stroke-deep"
        />
        {arc > 0 && (
          <circle
            cx="60"
            cy="60"
            r={RADIUS}
            fill="none"
            strokeWidth="12"
            strokeDasharray={`${arc} ${CIRCUMFERENCE}`}
            transform="rotate(-90 60 60)"
            className="stroke-blush"
          />
        )}
      </svg>
      <div
        aria-hidden="true"
        className="absolute inset-0 flex flex-col items-center justify-center"
      >
        <span className="font-display text-[22px] font-bold">
          {formatPercent(percent)}
        </span>
        <span className="text-[11px] text-rose">Win rate</span>
      </div>
    </div>
  );
}
