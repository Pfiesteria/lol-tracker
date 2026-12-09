"use client";

import { useChampions } from "@/lib/queries";
import { useStaticData } from "../static-data";

// Games and win rate per champion, most played first.
export function ChampionTable({ accountId }: { accountId: string }) {
  const champions = useChampions(accountId);
  const { champions: names } = useStaticData();
  const rows = champions.data?.champions ?? [];

  return (
    <>
      <h2 className="text-lg font-medium">Champions</h2>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left">
            <tr className="border-b">
              <th className="py-2 pr-3">Champion</th>
              <th className="py-2 pr-3">Games</th>
              <th className="py-2 pr-3">Wins</th>
              <th className="py-2 pr-3">Losses</th>
              <th className="py-2 pr-3">Win Rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.championId} className="border-b last:border-b-0">
                <td className="py-2 pr-3">
                  {names[r.championId]?.name ?? `Champion ${r.championId}`}
                </td>
                <td className="py-2 pr-3">{r.games}</td>
                <td className="py-2 pr-3">{r.wins}</td>
                <td className="py-2 pr-3">{r.losses}</td>
                <td className="py-2 pr-3">{r.winRatePercent.toFixed(2)}%</td>
              </tr>
            ))}

            {rows.length === 0 && (
              <tr>
                <td className="py-3 text-neutral-600" colSpan={5}>
                  {champions.isPending
                    ? "Loading…"
                    : champions.isError
                      ? champions.error.message
                      : "No champion data returned."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
