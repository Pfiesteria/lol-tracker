import { describe, expect, it } from "vitest";
import type { MatchesPage, MatchSummary, SyncResult } from "@repo/contracts";
import {
  flattenPages,
  mayHaveOlderGames,
  nextCursor,
  PAGE_SIZE,
} from "./match-history";

const game = (matchId: string, gameStartAt: string) =>
  ({ matchId, gameStartAt }) as MatchSummary;

const page = (...matches: MatchSummary[]): MatchesPage => ({
  accountId: "acc1",
  total: 99,
  matches,
});

const loadResult = (matchCountFetched: number) =>
  ({ matchCountFetched }) as SyncResult;

describe("match history paging", () => {
  it("lists every loaded game once, newest first", () => {
    const pages = [
      page(
        game("c", "2026-12-03T00:00:00Z"),
        game("b", "2026-12-02T00:00:00Z"),
      ),
      // Overlaps the first page by one game.
      page(
        game("b", "2026-12-02T00:00:00Z"),
        game("a", "2026-12-01T00:00:00Z"),
      ),
    ];

    expect(flattenPages(pages).map((g) => g.matchId)).toEqual(["c", "b", "a"]);
  });

  it("pages back from the oldest game loaded, even after an empty page", () => {
    const pages = [
      page(
        game("b", "2026-12-02T00:00:00Z"),
        game("a", "2026-12-01T00:00:00Z"),
      ),
      page(),
    ];

    expect(nextCursor(pages)).toBe("2026-12-01T00:00:00Z");
    expect(nextCursor([page()])).toBeUndefined();
  });

  it("expects older games after a full first page", () => {
    const full = page(
      ...Array.from({ length: PAGE_SIZE }, (_, i) =>
        game(String(i), `2026-12-01T00:00:${String(i).padStart(2, "0")}Z`),
      ),
    );

    expect(mayHaveOlderGames(full, undefined)).toBe(true);
    expect(
      mayHaveOlderGames(page(game("a", "2026-12-01T00:00:00Z")), undefined),
    ).toBe(false);
    expect(mayHaveOlderGames(undefined, undefined)).toBe(false);
  });

  it("after a Load more, goes by how many games Riot returned", () => {
    const first = page(game("a", "2026-12-01T00:00:00Z"));

    expect(mayHaveOlderGames(first, loadResult(PAGE_SIZE))).toBe(true);
    expect(mayHaveOlderGames(first, loadResult(3))).toBe(false);
  });
});
