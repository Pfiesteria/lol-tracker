"use client";

import { useStaticData } from "./static-data";
import { GameIcon } from "./GameIcon";
import {
  championIconUrl,
  itemIconUrl,
  runeIconUrl,
  spellIconUrl,
  versionForPatch,
} from "@/lib/icons";

export function useChampionName(championId: number): string {
  return (
    useStaticData().champions[championId]?.name ?? `Champion ${championId}`
  );
}

export function ChampionIcon({
  championId,
  size,
}: {
  championId: number;
  size: number;
}) {
  const { champions, versions } = useStaticData();
  const champion = champions[championId];
  const src =
    champion && versions[0]
      ? championIconUrl(versions[0], champion.image)
      : null;
  return (
    <GameIcon
      src={src}
      alt={champion?.name ?? `Champion ${championId}`}
      size={size}
    />
  );
}

// The seven item slots (the last is the trinket); 0 is an empty slot. Icons
// come from the game's own patch, so removed items still show.
export function ItemRow({
  items,
  patch,
  size = 32,
}: {
  items: number[];
  patch: string | null;
  size?: number;
}) {
  const { items: names, versions } = useStaticData();
  const version = versionForPatch(versions, patch);

  return (
    <div className="flex flex-wrap gap-1">
      {items.map((itemId, slot) =>
        itemId > 0 ? (
          <GameIcon
            key={`${slot}-${itemId}`}
            src={version ? itemIconUrl(version, itemId) : null}
            alt={names[itemId] ?? `Item ${itemId}`}
            size={size}
          />
        ) : (
          <span
            key={`${slot}-empty`}
            style={{ width: size, height: size }}
            className="inline-block shrink-0 rounded border border-neutral-300 bg-neutral-200/40"
          />
        ),
      )}
    </div>
  );
}

// Summoner spells over each other, then the keystone and the secondary
// rune tree.
export function SpellsAndRunes({
  summonerSpells,
  keystone,
  secondaryStyle,
  size = 20,
}: {
  summonerSpells: number[];
  keystone: number | null;
  secondaryStyle: number | null;
  size?: number;
}) {
  const { spells, runes, versions } = useStaticData();

  const spellIcon = (id: number) => {
    const spell = spells[id];
    return (
      <GameIcon
        key={`spell-${id}`}
        src={
          spell && versions[0] ? spellIconUrl(versions[0], spell.image) : null
        }
        alt={spell?.name ?? `Spell ${id}`}
        size={size}
      />
    );
  };
  const runeIcon = (id: number | null, label: string) => {
    if (id === null) return null;
    const rune = runes[id];
    return (
      <GameIcon
        key={`rune-${id}`}
        src={rune ? runeIconUrl(rune.image) : null}
        alt={rune?.name ?? label}
        size={size}
        className="rounded-full bg-neutral-900/80"
      />
    );
  };

  return (
    <div className="flex gap-0.5">
      <div className="flex flex-col gap-0.5">
        {summonerSpells.map(spellIcon)}
      </div>
      {(keystone !== null || secondaryStyle !== null) && (
        <div className="flex flex-col gap-0.5">
          {runeIcon(keystone, "Keystone")}
          {runeIcon(secondaryStyle, "Secondary runes")}
        </div>
      )}
    </div>
  );
}
