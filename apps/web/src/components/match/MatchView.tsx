"use client";

import Link from "next/link";
import type { MatchDetail } from "@repo/contracts";
import { formatDuration, kdaRatio, ordinal } from "@/lib/format";
import { queueName } from "@/lib/queues";
import { RESULT_LABEL, resultOf } from "@/lib/results";
import {
  formatRiotId,
  playerPath,
  regionOfMatch,
  type RiotId,
} from "@/lib/riot-id";
import { findHighlighted, teamTotals } from "@/lib/scoreboard";
import { useChampionName } from "../game-icons";
import { ChevronLeftIcon } from "../icons";
import { LocalTime } from "../LocalTime";
import { GameDetails } from "./GameDetails";
import { Scoreboard } from "./Scoreboard";

const HEADER_TONES = {
  win: "border-win-line bg-win",
  loss: "border-loss-line bg-loss",
  remake: "border-dashed border-line bg-remake",
};

// The match page: what was played, the player it was opened from, and
// every player.
export function MatchView({
  match,
  player,
}: {
  match: MatchDetail;
  // The player whose game this was opened from, to highlight.
  player: RiotId | null;
}) {
  const highlight = player ? { riotId: player } : undefined;
  const found = findHighlighted(match, highlight);
  const result = found ? resultOf(found.player) : null;
  const region = regionOfMatch(match.matchId, match.platformId);
  const arena = match.teams.some((t) => t.placement !== null);
  const queue = queueName(match.queueId, match.gameMode);

  return (
    <main className="mx-auto flex max-w-300 flex-col gap-5 px-6 pt-6 pb-10">
      {player && region && (
        <Link
          href={playerPath(region, player)}
          className="flex items-center gap-1.5 self-start font-semibold"
        >
          <ChevronLeftIcon size={16} />
          Back to {formatRiotId(player)}
        </Link>
      )}

      <section
        className={`flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-2xl border p-6 ${
          result ? HEADER_TONES[result] : "border-line bg-surface"
        }`}
      >
        <div className="flex flex-col gap-1">
          {result && (
            <p className="text-[13px] font-semibold text-blush">{queue}</p>
          )}
          <h1 className="font-display text-4xl leading-tight font-bold">
            {result ? RESULT_LABEL[result] : queue}
          </h1>
          <p className="text-[13px] text-rose">
            {match.gameStartAt ? (
              <LocalTime iso={match.gameStartAt} />
            ) : (
              "Unknown date"
            )}
            {" · "}
            {formatDuration(match.durationSec)}
            {match.patch ? ` · Patch ${match.patch}` : ""}
          </p>
        </div>
        {arena ? (
          found?.team.placement ? (
            <p className="font-display text-4xl font-bold">
              {ordinal(found.team.placement)}{" "}
              <span className="text-xl font-medium text-rose">place</span>
            </p>
          ) : null
        ) : (
          <Score match={match} />
        )}
      </section>

      {found && player && (
        <YourGame match={match} found={found} riotId={player} />
      )}

      <Scoreboard match={match} highlight={highlight} />
    </main>
  );
}

// Team kills, blue against red.
function Score({ match }: { match: MatchDetail }) {
  const blue = match.teams.find((t) => t.id === 100);
  const red = match.teams.find((t) => t.id === 200);
  if (!blue || !red) return null;

  const side = (label: string, team: typeof blue) => (
    <div className="flex flex-col items-center gap-0.5">
      <span className={`text-xs ${team.win ? "text-blush" : "text-rose"}`}>
        {label}
      </span>
      <span
        className={`font-display text-[40px] leading-none font-bold ${
          team.win ? "" : "text-rose"
        }`}
      >
        {teamTotals(team).kills}
      </span>
    </div>
  );

  return (
    <div className="flex items-center gap-6" aria-label="Team kills">
      {side("Blue team", blue)}
      <span aria-hidden="true" className="font-display text-[28px] text-rose">
        –
      </span>
      {side("Red team", red)}
    </div>
  );
}

function YourGame({
  match,
  found,
  riotId,
}: {
  match: MatchDetail;
  found: NonNullable<ReturnType<typeof findHighlighted>>;
  riotId: RiotId;
}) {
  const { player } = found;
  const champion = useChampionName(player.championId);

  return (
    <section
      aria-labelledby="your-game"
      className="flex flex-col gap-3.5 rounded-2xl border border-line bg-surface p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="your-game" className="font-display text-[17px] font-semibold">
          Your game
        </h2>
        <span className="text-[13px] text-rose">
          {formatRiotId(riotId)} on {champion} · {player.kills} /{" "}
          {player.deaths} / {player.assists} ·{" "}
          {kdaRatio(player.kills, player.deaths, player.assists)} KDA
        </span>
      </div>
      <GameDetails
        stats={player}
        durationSec={match.durationSec}
        patch={match.patch}
      />
    </section>
  );
}
