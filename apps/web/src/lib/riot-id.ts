// Riot IDs in page URLs: /players/<region>/<Name>-<TAG>.

export const REGIONS = ["americas", "europe", "asia", "sea"] as const;
export type Region = (typeof REGIONS)[number];

export function isRegion(value: string): value is Region {
  return (REGIONS as readonly string[]).includes(value);
}

export const REGION_LABELS: Record<Region, string> = {
  americas: "Americas",
  europe: "Europe",
  asia: "Asia",
  sea: "SEA",
};

// "Americas" for "americas"; an unknown value as it is.
export function regionLabel(region: string): string {
  return isRegion(region) ? REGION_LABELS[region] : region;
}

export type RiotId = { gameName: string; tagLine: string };

// Game names are 3-16 characters and may contain spaces, dashes and
// non-Latin letters. Tag lines are 2-5 letters or digits, so the last dash
// in "<Name>-<TAG>" always separates the two.
const TAG_LINE = /^[\p{L}\p{N}]{2,5}$/u;

// The URL segment for a Riot ID, percent-encoded.
export function toRiotIdSlug({ gameName, tagLine }: RiotId): string {
  return `${encodeURIComponent(gameName)}-${encodeURIComponent(tagLine)}`;
}

// The Riot ID in a URL segment, which may or may not still be
// percent-encoded. Null when it isn't a valid Riot ID.
export function parseRiotIdSlug(segment: string): RiotId | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }

  const dash = decoded.lastIndexOf("-");
  if (dash < 0) return null;
  const gameName = decoded.slice(0, dash);
  const tagLine = decoded.slice(dash + 1);

  // Counted in characters, not UTF-16 units.
  const nameLength = [...gameName].length;
  if (nameLength < 3 || nameLength > 16 || gameName.trim() !== gameName) {
    return null;
  }
  if (!TAG_LINE.test(tagLine)) return null;

  return { gameName, tagLine };
}

// What someone typed in a search box, like "Some Name#NA1". The last '#'
// separates the tag, as game names can't contain one. The rules match the
// API's, so a bad Riot ID is explained here rather than by a 400.
export function parseRiotIdInput(
  input: string,
): { riotId: RiotId } | { error: string } {
  const text = input.trim();
  if (!text) return { error: "Enter a Riot ID, like Name#NA1." };

  const hash = text.lastIndexOf("#");
  const gameName = hash < 0 ? text : text.slice(0, hash).trim();
  const tagLine = hash < 0 ? "" : text.slice(hash + 1).trim();
  if (!tagLine) return { error: "Add the tag, like Name#NA1." };

  const nameLength = [...gameName].length;
  if (nameLength < 3 || nameLength > 16) {
    return { error: "Game names are 3 to 16 characters." };
  }
  if (!TAG_LINE.test(tagLine)) {
    return { error: "Tags are 2 to 5 letters or digits." };
  }
  return { riotId: { gameName, tagLine } };
}

export function formatRiotId({ gameName, tagLine }: RiotId): string {
  return `${gameName}#${tagLine}`;
}

export function playerPath(region: string, riotId: RiotId): string {
  return `/players/${region}/${toRiotIdSlug(riotId)}`;
}

export function matchPath(matchId: string): string {
  return `/matches/${encodeURIComponent(matchId)}`;
}

// The regional route serving each platform's matches, as in the API's
// riot/platforms.ts.
const REGION_BY_PLATFORM: Record<string, Region> = {
  NA1: "americas",
  BR1: "americas",
  LA1: "americas",
  LA2: "americas",
  EUW1: "europe",
  EUN1: "europe",
  TR1: "europe",
  RU: "europe",
  ME1: "europe",
  KR: "asia",
  JP1: "asia",
  OC1: "sea",
  SG2: "sea",
  TW2: "sea",
  VN2: "sea",
  PH2: "sea",
  TH2: "sea",
};

// The region of a match, from its platform or, failing that, the prefix of
// its ID (e.g. "EUW1" in "EUW1_123").
export function regionOfMatch(
  matchId: string,
  platformId: string | null,
): Region | null {
  const platform = (platformId ?? matchId.split("_", 1)[0]).toUpperCase();
  return REGION_BY_PLATFORM[platform] ?? null;
}
