import type { MatchesPage, MatchSummary, SyncResult } from "@repo/contracts";

// Games per page of an account's match history, and per Load more.
export const PAGE_SIZE = 10;

// All loaded games, newest first, each once.
export function flattenPages(pages: MatchesPage[]): MatchSummary[] {
  const byId = new Map<string, MatchSummary>();
  for (const page of pages) {
    for (const match of page.matches) byId.set(match.matchId, match);
  }
  return [...byId.values()].sort(
    (a, b) =>
      new Date(b.gameStartAt).getTime() - new Date(a.gameStartAt).getTime(),
  );
}

// Cursor for the next page: the start of the oldest game loaded so far.
// Undefined when nothing is loaded, as there is nothing to page back from.
export function nextCursor(pages: MatchesPage[]): string | undefined {
  const games = flattenPages(pages);
  return games.at(-1)?.gameStartAt;
}

// Whether Riot may hold games older than those loaded. After a Load more,
// a full page from Riot suggests more; before any, a full first page does.
export function mayHaveOlderGames(
  firstPage: MatchesPage | undefined,
  lastLoad: SyncResult | null | undefined,
): boolean {
  if (lastLoad) return lastLoad.matchCountFetched >= PAGE_SIZE;
  return (firstPage?.matches.length ?? 0) >= PAGE_SIZE;
}
