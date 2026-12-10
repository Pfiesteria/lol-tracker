"use client";

import { PlusIcon } from "../icons";
import { HEADER_SEARCH_ID } from "../site/ids";

// The last card in the grid: takes you to the header search.
export function TrackAnotherCard() {
  function focusSearch() {
    const input = document.getElementById(HEADER_SEARCH_ID);
    input?.scrollIntoView({ block: "center" });
    input?.focus();
  }

  return (
    <button
      type="button"
      onClick={focusSearch}
      className="flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-deep p-4.5 text-[15px] font-semibold text-blush hover:border-plum hover:text-ink"
    >
      <PlusIcon size={28} />
      Track another player
    </button>
  );
}
