import { describe, expect, it } from "vitest";
import {
  MAX_MY_PLAYERS,
  MY_PLAYERS_KEY,
  readPlayers,
  withoutPlayers,
  withPlayer,
} from "./my-players";

const storing = (text: string | null) => ({
  getItem: (key: string) => (key === MY_PLAYERS_KEY ? text : null),
});

describe("this browser's players", () => {
  it("reads the stored list", () => {
    expect(readPlayers(storing('["a","b"]'))).toEqual(["a", "b"]);
  });

  it.each([
    ["nothing stored", null],
    ["text that isn't JSON", "not json"],
    ["something other than a list", '{"a":1}'],
  ])("is empty with %s", (_label, text) => {
    expect(readPlayers(storing(text))).toEqual([]);
  });

  it("keeps only IDs, and no more than the limit", () => {
    const many = Array.from({ length: MAX_MY_PLAYERS + 5 }, (_, i) => `p${i}`);
    expect(readPlayers(storing(JSON.stringify(["a", 1, "", null, "b"])))).toEqual(
      ["a", "b"],
    );
    expect(readPlayers(storing(JSON.stringify(many)))).toHaveLength(
      MAX_MY_PLAYERS,
    );
  });

  it("puts a player first, once", () => {
    expect(withPlayer(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(withPlayer(["a"], "b")).toEqual(["b", "a"]);
  });

  it("drops the oldest player past the limit", () => {
    const full = Array.from({ length: MAX_MY_PLAYERS }, (_, i) => `p${i}`);
    const next = withPlayer(full, "new");
    expect(next).toHaveLength(MAX_MY_PLAYERS);
    expect(next[0]).toBe("new");
    expect(next).not.toContain(`p${MAX_MY_PLAYERS - 1}`);
  });

  it("removes players", () => {
    expect(withoutPlayers(["a", "b", "c"], ["a", "c"])).toEqual(["b"]);
  });
});
