"use client";

// The players this browser has opened, newest first: the home page's list.
// Kept in localStorage, so it belongs to the browser rather than to an
// account, and strangers on a shared site never see it.
import { useSyncExternalStore } from "react";

export const MY_PLAYERS_KEY = "lol-tracker:players";
export const MAX_MY_PLAYERS = 20;

type ReadableStorage = Pick<Storage, "getItem">;

// The stored list; empty when there is none or it isn't a list of IDs.
export function readPlayers(storage: ReadableStorage): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(MY_PLAYERS_KEY) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, MAX_MY_PLAYERS);
}

// The list with `id` first, once, and the oldest dropped past the limit.
export function withPlayer(ids: string[], id: string): string[] {
  return [id, ...ids.filter((x) => x !== id)].slice(0, MAX_MY_PLAYERS);
}

export function withoutPlayers(ids: string[], remove: string[]): string[] {
  return ids.filter((x) => !remove.includes(x));
}

// ---------------------------------------------------------------- the store

const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Blocked, e.g. by privacy settings: the list simply stays empty.
    return null;
  }
}

function write(ids: string[]) {
  try {
    storage()?.setItem(MY_PLAYERS_KEY, JSON.stringify(ids));
  } catch {
    // Full or blocked: the list isn't saved.
  }
  for (const listener of listeners) listener();
}

function current(): string[] {
  const s = storage();
  return s ? readPlayers(s) : [];
}

// Puts the player first in this browser's list.
export function addMyPlayer(id: string) {
  const ids = current();
  if (ids[0] !== id) write(withPlayer(ids, id));
}

export function removeMyPlayers(remove: string[]) {
  write(withoutPlayers(current(), remove));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Other tabs' changes arrive as storage events.
  const onStorage = (e: StorageEvent) => {
    if (e.key === MY_PLAYERS_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// The same array while the stored text is unchanged, as
// useSyncExternalStore requires.
let snapshotText: string | null | undefined;
let snapshot: string[] = [];
function getSnapshot(): string[] {
  let text: string | null = null;
  try {
    text = storage()?.getItem(MY_PLAYERS_KEY) ?? null;
  } catch {
    text = null;
  }
  if (text !== snapshotText) {
    snapshotText = text;
    snapshot = readPlayers({ getItem: () => text });
  }
  return snapshot;
}

// The list, or null while rendering on the server and hydrating, when the
// browser's storage can't be read yet.
export function useMyPlayers(): string[] | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
