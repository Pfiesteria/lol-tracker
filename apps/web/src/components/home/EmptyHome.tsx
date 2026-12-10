import { TrackPlayerForm } from "../site/TrackPlayerForm";
import { LatestGames } from "./LatestGames";

const NO_ACCOUNTS = new Map();

// The home page before this browser has opened any player.
export function EmptyHome({ now }: { now: number }) {
  return (
    <>
      <section aria-labelledby="players" className="flex flex-col gap-4.5">
        <div>
          <h1 id="players" className="font-display text-[30px] font-bold">
            Tracked players
          </h1>
          <p className="mt-1 text-sm text-rose">No players yet</p>
        </div>

        <div className="flex flex-col items-center gap-6 rounded-[20px] border-2 border-dashed border-line px-6 pt-11 pb-12 text-center">
          <EmptyCardsDrawing />
          <div className="flex flex-col items-center gap-2.5">
            <h2 className="font-display text-2xl font-bold">
              Track your first player
            </h2>
            <p className="max-w-120 text-[15px] leading-relaxed text-rose">
              Enter a Riot ID to start. Their recent games download right away,
              and new ones arrive in the background.
            </p>
          </div>
          <TrackPlayerForm size="large" inputId="first-player" />
        </div>
      </section>

      <LatestGames games={[]} accounts={NO_ACCOUNTS} now={now} />
    </>
  );
}

// Three empty player cards, the middle one raised.
function EmptyCardsDrawing() {
  const side = (
    <span className="flex h-19 w-29 flex-col gap-2 rounded-xl border border-raised bg-[#2a0047] p-3">
      <span className="flex items-center gap-2">
        <span className="size-5.5 rounded-md bg-raised" />
        <span className="h-2 w-13 rounded bg-raised" />
      </span>
      <span className="h-3 w-16 rounded bg-raised" />
      <span className="h-1 rounded-sm bg-raised" />
    </span>
  );
  return (
    <div aria-hidden="true" className="flex items-end gap-3">
      {side}
      <span className="flex h-23 w-33 flex-col gap-2.5 rounded-2xl border border-deep bg-surface p-3.5">
        <span className="flex items-center gap-2">
          <span className="size-6.5 rounded-lg border-2 border-plum bg-deep" />
          <span className="h-2.25 w-14.5 rounded bg-line" />
        </span>
        <span className="h-3.5 w-13 rounded bg-plum" />
        <span className="h-1.25 overflow-hidden rounded-sm bg-deep">
          <span className="block h-full w-[55%] bg-blush" />
        </span>
      </span>
      {side}
    </div>
  );
}
