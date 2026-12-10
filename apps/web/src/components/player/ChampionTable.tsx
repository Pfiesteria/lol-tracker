"use client";

import { useState } from "react";
import type { ChampionStats } from "@repo/contracts";
import { formatPercent } from "@/lib/format";
import { useChampions } from "@/lib/queries";
import { ChampionIcon, useChampionName } from "../game-icons";

// Champions shown before "Show all".
const TOP = 6;

// Games and win rate per champion, most played first.
export function ChampionTable({ accountId }: { accountId: string }) {
  const champions = useChampions(accountId);
  const [showAll, setShowAll] = useState(false);
  const rows = champions.data?.champions ?? [];
  const shown = showAll ? rows : rows.slice(0, TOP);

  const head =
    "pb-2 text-[11px] font-semibold tracking-[0.04em] text-rose uppercase";

  return (
    <section
      aria-labelledby="champions"
      className="rounded-2xl border border-line bg-surface px-5 pt-5 pb-3"
    >
      <h2 id="champions" className="mb-3 font-display text-[17px] font-semibold">
        Champions
      </h2>

      {rows.length === 0 ? (
        <p className="pb-2 text-rose">
          {champions.isPending
            ? "Loading…"
            : champions.isError
              ? champions.error.message
              : "No games stored yet."}
        </p>
      ) : (
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th scope="col" className={`${head} w-[38%] text-left`}>
                Champion
              </th>
              <th scope="col" className={`${head} w-[14%] text-right`}>
                Games
              </th>
              <th scope="col" className={`${head} w-[20%] text-right`}>
                W / L
              </th>
              <th scope="col" className={`${head} w-[28%] text-right`}>
                Win rate
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <ChampionRow key={row.championId} row={row} />
            ))}
          </tbody>
        </table>
      )}

      {rows.length > TOP && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="mt-2 w-full cursor-pointer py-2.5 text-center text-[13px] font-semibold text-blush hover:text-white"
        >
          {showAll ? `Show top ${TOP}` : `Show all ${rows.length} champions`}
        </button>
      )}
    </section>
  );
}

function ChampionRow({ row }: { row: ChampionStats }) {
  const name = useChampionName(row.championId);
  const strong = row.winRatePercent >= 50;
  const cell = "border-t border-divider py-2 align-middle";

  return (
    <tr>
      <th scope="row" className={`${cell} text-left font-semibold`}>
        <span className="flex items-center gap-2.5">
          <ChampionIcon championId={row.championId} size={28} />
          <span className="truncate">{name}</span>
        </span>
      </th>
      <td className={`${cell} text-right`}>{row.games}</td>
      <td className={`${cell} text-right whitespace-nowrap text-rose`}>
        {row.wins} / {row.losses}
      </td>
      <td className={`${cell} text-right`}>
        <span className="flex flex-col items-end gap-1">
          <span
            className={`font-semibold ${strong ? "text-blush" : "text-rose"}`}
          >
            {formatPercent(row.winRatePercent)}
          </span>
          <span className="h-1 w-14 overflow-hidden rounded-sm bg-line">
            <span
              className={`block h-full ${strong ? "bg-blush" : "bg-plum"}`}
              style={{ width: `${row.winRatePercent}%` }}
            />
          </span>
        </span>
      </td>
    </tr>
  );
}
