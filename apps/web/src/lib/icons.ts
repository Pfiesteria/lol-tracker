// Image URLs on Riot's DataDragon CDN.
export const DDRAGON_BASE = "https://ddragon.leagueoflegends.com";

// The DataDragon version for a game's "major.minor" patch, so items removed
// since then still have icons. Falls back to the newest version.
export function versionForPatch(
  versions: string[],
  patch: string | null,
): string | null {
  if (patch) {
    // Newest first, so this is the last release of that patch.
    const forPatch = versions.find((v) => v.startsWith(`${patch}.`));
    if (forPatch) return forPatch;
  }
  return versions[0] ?? null;
}

// `image` is the file name DataDragon gives, e.g. "Ahri.png".
export function championIconUrl(version: string, image: string): string {
  return `${DDRAGON_BASE}/cdn/${version}/img/champion/${image}`;
}

// Profile icons are never removed, so the newest version has every one
// but the very newest.
export function profileIconUrl(version: string, iconId: number): string {
  return `${DDRAGON_BASE}/cdn/${version}/img/profileicon/${iconId}.png`;
}

export function itemIconUrl(version: string, itemId: number): string {
  return `${DDRAGON_BASE}/cdn/${version}/img/item/${itemId}.png`;
}

export function spellIconUrl(version: string, image: string): string {
  return `${DDRAGON_BASE}/cdn/${version}/img/spell/${image}`;
}

// Rune icons aren't versioned; `icon` is a path such as
// "perk-images/Styles/7200_Domination.png".
export function runeIconUrl(icon: string): string {
  return `${DDRAGON_BASE}/cdn/img/${icon}`;
}
