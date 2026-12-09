// Game data from Riot's DataDragon: names and images of champions, summoner
// spells, runes and items. Loaded on the server, cached for a day, and handed
// to client components (see components/static-data.tsx), so browsers don't
// each download the full files.
import { DDRAGON_BASE } from "./icons";

export type NamedImage = { name: string; image: string };

export type StaticData = {
  // DataDragon versions, newest first.
  versions: string[];
  champions: Record<number, NamedImage>;
  spells: Record<number, NamedImage>;
  // Keystones and other runes, and rune trees; `image` is an icon path.
  runes: Record<number, NamedImage>;
  // Item names.
  items: Record<number, string>;
};

export const EMPTY_STATIC_DATA: StaticData = {
  versions: [],
  champions: {},
  spells: {},
  runes: {},
  items: {},
};

// The parts of DataDragon's files that are used.
type KeyedRecords = {
  data: Record<string, { key: string; name: string; image: { full: string } }>;
};
type RuneTree = {
  id: number;
  name: string;
  icon: string;
  slots: { runes: { id: number; name: string; icon: string }[] }[];
};
type ItemRecords = { data: Record<string, { name: string }> };

export type DDragonFiles = {
  versions: string[];
  champions?: KeyedRecords;
  spells?: KeyedRecords;
  runes?: RuneTree[];
  items?: ItemRecords;
};

// Champion and spell files are keyed by name; their numeric ID is `key`.
function byNumericKey(file: KeyedRecords | undefined) {
  const out: Record<number, NamedImage> = {};
  for (const record of Object.values(file?.data ?? {})) {
    const id = Number(record.key);
    if (Number.isInteger(id)) {
      out[id] = { name: record.name, image: record.image.full };
    }
  }
  return out;
}

export function buildStaticData(files: DDragonFiles): StaticData {
  const runes: Record<number, NamedImage> = {};
  for (const tree of files.runes ?? []) {
    runes[tree.id] = { name: tree.name, image: tree.icon };
    for (const slot of tree.slots) {
      for (const rune of slot.runes) {
        runes[rune.id] = { name: rune.name, image: rune.icon };
      }
    }
  }

  const items: Record<number, string> = {};
  for (const [id, item] of Object.entries(files.items?.data ?? {})) {
    items[Number(id)] = item.name;
  }

  return {
    versions: files.versions,
    champions: byNumericKey(files.champions),
    spells: byNumericKey(files.spells),
    runes,
    items,
  };
}

const ONE_DAY_S = 24 * 60 * 60;
// A page waits for this data, so a hung DataDragon mustn't hang it.
const TIMEOUT_MS = 5_000;

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${DDRAGON_BASE}${path}`, {
    next: { revalidate: ONE_DAY_S },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`DataDragon ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

// Never throws: if DataDragon is unreachable the pages render with names
// and icons left out. Next.js caches only successful (200) responses, so
// the next request tries again.
export async function getStaticData(): Promise<StaticData> {
  let versions: string[];
  try {
    versions = await fetchJson<string[]>("/api/versions.json");
    if (versions.length === 0) throw new Error("No DataDragon versions");
  } catch (err) {
    console.warn("Could not load DataDragon versions:", err);
    return EMPTY_STATIC_DATA;
  }

  const base = `/cdn/${versions[0]}/data/en_US`;
  const [champions, spells, runes, items] = await Promise.allSettled([
    fetchJson<KeyedRecords>(`${base}/champion.json`),
    fetchJson<KeyedRecords>(`${base}/summoner.json`),
    fetchJson<RuneTree[]>(`${base}/runesReforged.json`),
    fetchJson<ItemRecords>(`${base}/item.json`),
  ]);

  const value = <T>(result: PromiseSettledResult<T>): T | undefined => {
    if (result.status === "fulfilled") return result.value;
    console.warn("Could not load DataDragon data:", result.reason);
    return undefined;
  };

  return buildStaticData({
    versions,
    champions: value(champions),
    spells: value(spells),
    runes: value(runes),
    items: value(items),
  });
}
