import Link from "next/link";
import { HEADER_SEARCH_ID } from "./ids";
import { TrackPlayerForm } from "./TrackPlayerForm";

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-300 flex-wrap items-center justify-between gap-x-6 gap-y-3 px-6 py-3">
        <Link
          href="/"
          className="font-display text-xl font-bold tracking-tight text-ink hover:text-ink"
        >
          LoL Tracker
        </Link>
        <TrackPlayerForm size="compact" inputId={HEADER_SEARCH_ID} />
      </div>
    </header>
  );
}
