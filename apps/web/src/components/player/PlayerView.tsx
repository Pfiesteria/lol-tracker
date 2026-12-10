"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { isNotFound } from "@/lib/api";
import { useAccountByRiotId, useTrackAccount } from "@/lib/queries";
import {
  formatRiotId,
  playerPath,
  type Region,
  type RiotId,
} from "@/lib/riot-id";
import { ErrorBanner } from "../ErrorBanner";
import { PlayerDashboard } from "./PlayerDashboard";

// A player's page. Finds the tracked account for the Riot ID in the URL, or
// starts tracking it if nobody has looked it up yet.
export function PlayerView({
  region,
  riotId,
}: {
  region: Region;
  riotId: RiotId;
}) {
  const router = useRouter();
  const lookup = useAccountByRiotId(riotId);
  const { mutate: startTracking, ...track } = useTrackAccount();
  const notTracked = lookup.isError && isNotFound(lookup.error);
  const name = formatRiotId(riotId);

  // Track an unknown Riot ID once per page, not on every render.
  const requested = useRef<string | null>(null);
  useEffect(() => {
    const key = `${region}/${name.toLowerCase()}`;
    if (!notTracked || requested.current === key) return;
    requested.current = key;
    startTracking({ ...riotId, region });
  }, [notTracked, region, name, riotId, startTracking]);

  // Show the account's own spelling and region in the address bar.
  const account = lookup.data;
  useEffect(() => {
    if (!account) return;
    if (
      account.gameName !== riotId.gameName ||
      account.tagLine !== riotId.tagLine ||
      account.region !== region
    ) {
      router.replace(playerPath(account.region, account));
    }
  }, [account, riotId, region, router]);

  // Keyed by account, so moving to another player's page starts fresh.
  if (account) return <PlayerDashboard key={account.id} account={account} />;

  let message: string | null = null;
  if (track.isError) {
    message = isNotFound(track.error)
      ? `No Riot account named ${name}.`
      : track.error.message;
  } else if (lookup.isError && !notTracked) {
    message = lookup.error.message;
  }

  return (
    <main className="mx-auto flex max-w-300 flex-col gap-5 px-6 pt-6 pb-10">
      <h1 className="font-display text-[30px] font-bold">{name}</h1>
      {message ? (
        <ErrorBanner message={message} />
      ) : (
        <div className="text-rose">
          {notTracked ? `Looking up ${name}…` : "Loading…"}
        </div>
      )}
    </main>
  );
}
