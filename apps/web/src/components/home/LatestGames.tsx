"use client";

import Link from "next/link";
import type { Account, LatestGame } from "@repo/contracts";
import { formatRelativeTime } from "@/lib/format";
import { queueName } from "@/lib/queues";
import { RESULT_LABEL, resultOf } from "@/lib/results";
import { matchPath, playerPath, toRiotIdSlug } from "@/lib/riot-id";
import { ChampionIcon, useChampionName } from "../game-icons";
import { ClockIcon } from "../icons";

const RESULT_STYLE = {
  win: "text-blush",
  loss: "text-rose",
  remake: "text-remake-ink",
};

// The newest games of this browser's players, together.
export function LatestGames({
  games,
  accounts,
  now,
  loading = false,
}: {
  games: LatestGame[];
  accounts: Map<string, Account>;
  now: number;
  loading?: boolean;
}) {
  return (
    <section aria-labelledby="latest-games" className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="latest-games" className="font-display text-xl font-semibold">
          Latest games
        </h2>
        {games.length > 0 && (
          <span className="text-[13px] text-rose">
            Across your tracked players
          </span>
        )}
      </div>

      {games.length === 0 ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-line bg-surface px-6 py-7 text-rose">
          <ClockIcon size={20} />
          {loading
            ? "Loading games…"
            : "Games from your tracked players will show up here."}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-190 border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-[11px] font-semibold tracking-wider text-rose uppercase">
                <th scope="col" className="w-[24%] px-4 pt-3.5 pb-2.5 font-semibold">
                  Player
                </th>
                <th scope="col" className="w-[20%] px-4 pt-3.5 pb-2.5 font-semibold">
                  Champion
                </th>
                <th scope="col" className="w-[14%] px-4 pt-3.5 pb-2.5 font-semibold">
                  Result
                </th>
                <th scope="col" className="w-[14%] px-4 pt-3.5 pb-2.5 font-semibold">
                  K / D / A
                </th>
                <th scope="col" className="w-[16%] px-4 pt-3.5 pb-2.5 font-semibold">
                  Queue
                </th>
                <th scope="col" className="w-[12%] px-4 pt-3.5 pb-2.5 text-right font-semibold">
                  When
                </th>
              </tr>
            </thead>
            <tbody>
              {games.map((game) => (
                <GameRow
                  key={`${game.matchId}-${game.accountId}`}
                  game={game}
                  account={accounts.get(game.accountId)}
                  now={now}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function GameRow({
  game,
  account,
  now,
}: {
  game: LatestGame;
  account: Account | undefined;
  now: number;
}) {
  const champion = useChampionName(game.championId);
  const result = resultOf(game);
  const cell = "border-t border-divider px-4 py-3 align-middle";
  const matchHref = account
    ? `${matchPath(game.matchId)}?player=${toRiotIdSlug(account)}`
    : matchPath(game.matchId);

  return (
    <tr>
      <th scope="row" className={`${cell} text-left font-semibold`}>
        {account ? (
          <Link
            href={playerPath(account.region, account)}
            className="text-ink hover:underline"
          >
            {account.gameName}
            <span className="font-normal text-rose">#{account.tagLine}</span>
          </Link>
        ) : (
          "Unknown player"
        )}
      </th>
      <td className={cell}>
        <span className="flex items-center gap-2.5">
          <ChampionIcon championId={game.championId} size={28} />
          {champion}
        </span>
      </td>
      <td className={`${cell} font-bold`}>
        <Link
          href={matchHref}
          className={`${RESULT_STYLE[result]} hover:underline`}
        >
          {RESULT_LABEL[result]}
        </Link>
      </td>
      <td className={`${cell} font-semibold whitespace-nowrap`}>
        {game.kills} / {game.deaths} / {game.assists}
      </td>
      <td className={`${cell} text-rose`}>
        {queueName(game.queueId, game.gameMode)}
      </td>
      <td className={`${cell} text-right whitespace-nowrap text-rose`}>
        {formatRelativeTime(game.gameStartAt, now)}
      </td>
    </tr>
  );
}
