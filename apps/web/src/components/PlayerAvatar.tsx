"use client";

import { profileIconUrl } from "@/lib/icons";
import { GameIcon } from "./GameIcon";
import { useStaticData } from "./static-data";

// Outer size in pixels, and the frame's classes. The 2px border is inside
// the size, so the icon is 4px smaller.
const SIZES = {
  md: { px: 44, frame: "size-11 rounded-xl text-lg" },
  lg: { px: 72, frame: "size-18 rounded-2xl text-[30px]" },
};

// A player's profile icon in a plum frame; their first letter when there's
// no icon yet or DataDragon doesn't have it. Decorative: the name is always
// beside it.
export function PlayerAvatar({
  name,
  profileIconId,
  size,
}: {
  name: string;
  profileIconId: number | null;
  size: keyof typeof SIZES;
}) {
  const { versions } = useStaticData();
  const { px, frame } = SIZES[size];
  const src =
    profileIconId !== null && versions[0]
      ? profileIconUrl(versions[0], profileIconId)
      : null;
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";

  return (
    <span
      aria-hidden="true"
      className={`flex flex-none overflow-hidden border-2 border-plum bg-deep ${frame}`}
    >
      <GameIcon
        src={src}
        alt=""
        size={px - 4}
        className="rounded-none"
        fallback={
          <span className="flex size-full items-center justify-center font-display font-bold text-blush">
            {letter}
          </span>
        }
      />
    </span>
  );
}
