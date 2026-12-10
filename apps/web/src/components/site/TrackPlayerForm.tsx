"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTrackAccount } from "@/lib/queries";
import {
  parseRiotIdInput,
  playerPath,
  REGION_LABELS,
  REGIONS,
  type Region,
} from "@/lib/riot-id";
import { PlusIcon, SearchIcon } from "../icons";

// A Riot ID and region: looks the player up with Riot, starts tracking them
// and opens their page. Compact in the header; large on the empty home page.
export function TrackPlayerForm({
  size,
  inputId,
}: {
  size: "compact" | "large";
  inputId: string;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [region, setRegion] = useState<Region>("americas");
  const [inputError, setInputError] = useState<string | null>(null);

  const track = useTrackAccount();
  // Stays busy after success, until the player's page replaces this one.
  const busy = track.isPending || track.isSuccess;
  const error = inputError ?? track.error?.message ?? null;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseRiotIdInput(text);
    if ("error" in parsed) {
      setInputError(parsed.error);
      return;
    }
    setInputError(null);
    track.mutate(
      { ...parsed.riotId, region },
      {
        onSuccess: (account) =>
          router.push(playerPath(account.region, account)),
      },
    );
  }

  const large = size === "large";
  const field = `rounded-xl border border-deep text-ink placeholder:text-rose/80 ${
    large ? "h-13 bg-surface px-4 text-base" : "h-10 bg-page px-3.5"
  }`;

  return (
    <form
      onSubmit={onSubmit}
      aria-busy={busy}
      className={`flex flex-wrap items-center ${
        large ? "w-full max-w-155 gap-2.5" : "w-full gap-2 sm:w-auto"
      }`}
    >
      <label htmlFor={inputId} className="sr-only">
        Riot ID
      </label>
      <input
        id={inputId}
        type="text"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setInputError(null);
        }}
        placeholder={large ? "Game name#TAG" : "Look up a Riot ID, like Name#TAG"}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={inputError ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
        className={`${field} min-w-0 ${
          large ? "flex-[1_1_16rem]" : "flex-1 sm:w-75 sm:flex-none"
        }`}
      />
      <label htmlFor={`${inputId}-region`} className="sr-only">
        Region
      </label>
      <select
        id={`${inputId}-region`}
        value={region}
        onChange={(e) => setRegion(e.target.value as Region)}
        className={`${field} ${large ? "flex-[0_1_9rem]" : "text-blush"}`}
      >
        {REGIONS.map((r) => (
          <option key={r} value={r}>
            {REGION_LABELS[r]}
          </option>
        ))}
      </select>
      {large ? (
        <button
          type="submit"
          disabled={busy}
          className="flex h-13 cursor-pointer items-center gap-2 rounded-xl bg-plum px-5.5 text-[15px] font-semibold text-white hover:bg-plum-bright disabled:cursor-not-allowed disabled:opacity-60"
        >
          <PlusIcon />
          {busy ? "Looking up…" : "Track player"}
        </button>
      ) : (
        <button
          type="submit"
          disabled={busy}
          aria-label="Search"
          className="flex h-10 w-11 cursor-pointer items-center justify-center rounded-xl bg-plum text-white hover:bg-plum-bright disabled:cursor-not-allowed disabled:opacity-60"
        >
          <SearchIcon />
        </button>
      )}
      {error && (
        <p
          id={`${inputId}-error`}
          role="alert"
          className={`basis-full text-blush ${large ? "text-sm" : "text-xs"}`}
        >
          {error}
        </p>
      )}
    </form>
  );
}
