"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// A date and time in the viewer's own timezone and locale. Rendered in the
// browser only: the server's timezone may differ, which would make the
// server's HTML disagree with the browser's.
export function LocalTime({ iso }: { iso: string }) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <time dateTime={iso}>
      {inBrowser ? new Date(iso).toLocaleString() : ""}
    </time>
  );
}
