// Riot's DataDragon CDN. Centralized so a future host/path change is one edit.
const DDRAGON_BASE = "https://ddragon.leagueoflegends.com";

type DDragonVersionsResponse = string[];

type DDragonChampionRecord = {
  id: string;
  key: string;
  name: string;
};

export type ChampionMetadata = {
  id: string;
  name: string;
  iconUrl: string;
};

type DDragonChampionsResponse = {
  data: Record<string, DDragonChampionRecord>;
};

// Memoizes an async fetch. A failed fetch is not cached, so the next call retries.
function memoizeAsync<T>(fn: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null;
  return () => {
    if (!promise) {
      promise = fn().catch((err: unknown) => {
        promise = null;
        throw err;
      });
    }
    return promise;
  };
}

// DataDragon's version list, newest first. Fetched once and shared by all callers.
export const getDDragonVersions = memoizeAsync(async () => {
  const res = await fetch(`${DDRAGON_BASE}/api/versions.json`);

  if (!res.ok) {
    throw new Error("Failed to fetch DataDragon versions");
  }

  const versions = (await res.json()) as DDragonVersionsResponse;

  if (versions.length === 0) {
    throw new Error("No DataDragon versions available");
  }

  return versions;
});

// Picks the DataDragon version for a match's "major.minor" patch, so items that
// were removed since then still have icons. Falls back to the latest version.
export function versionForPatch(
  versions: string[],
  patch: string | null,
): string | null {
  if (patch) {
    // versions.json is newest first, so this is the last release of that patch.
    const forPatch = versions.find((v) => v.startsWith(`${patch}.`));
    if (forPatch) return forPatch;
  }
  return versions[0] ?? null;
}

//Gets more metadata about champions to map the champion ID to the correct names
async function fetchChampionMetadataMap(): Promise<
  Map<number, ChampionMetadata>
> {
  const [latest] = await getDDragonVersions();

  const champsRes = await fetch(
    `${DDRAGON_BASE}/cdn/${latest}/data/en_US/champion.json`,
  );

  if (!champsRes.ok) {
    throw new Error("Failed to fetch champion metadata");
  }

  const payload = (await champsRes.json()) as DDragonChampionsResponse;
  const map = new Map<number, ChampionMetadata>();

  for (const champ of Object.values(payload.data)) {
    const numericId = Number(champ.key);
    if (!Number.isNaN(numericId)) {
      map.set(numericId, {
        id: champ.id,
        name: champ.name,
        iconUrl: `${DDRAGON_BASE}/cdn/${latest}/img/champion/${champ.id}.png`,
      });
    }
  }

  return map;
}

export const getChampionMetadataMap = memoizeAsync(fetchChampionMetadataMap);

//Builds the DataDragon icon URL for a given item id (0 means an empty slot).
export function getItemIconUrl(version: string, itemId: number): string {
  return `${DDRAGON_BASE}/cdn/${version}/img/item/${itemId}.png`;
}
