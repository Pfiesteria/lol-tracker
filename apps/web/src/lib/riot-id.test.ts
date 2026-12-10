import { describe, expect, it } from "vitest";
import {
  isRegion,
  parseRiotIdInput,
  parseRiotIdSlug,
  playerPath,
  regionLabel,
  regionOfMatch,
  toRiotIdSlug,
} from "./riot-id";

describe("Riot ID URLs", () => {
  it.each([
    ["a plain name", { gameName: "Pfiesteria", tagLine: "NA1" }],
    ["a name with spaces", { gameName: "Some Name", tagLine: "EUW" }],
    ["a name with dashes", { gameName: "Jean-Luc-X", tagLine: "FR1" }],
    ["a non-Latin name", { gameName: "페이커", tagLine: "KR1" }],
    ["a non-Latin tag", { gameName: "Player", tagLine: "한국" }],
  ])("round-trips %s", (_label, riotId) => {
    const slug = toRiotIdSlug(riotId);

    // Next may hand the segment over either still encoded or decoded.
    expect(parseRiotIdSlug(slug)).toEqual(riotId);
    expect(parseRiotIdSlug(decodeURIComponent(slug))).toEqual(riotId);
  });

  it("percent-encodes spaces and non-Latin letters", () => {
    expect(toRiotIdSlug({ gameName: "Some Name", tagLine: "NA1" })).toBe(
      "Some%20Name-NA1",
    );
    expect(playerPath("asia", { gameName: "페이커", tagLine: "KR1" })).toBe(
      "/players/asia/%ED%8E%98%EC%9D%B4%EC%BB%A4-KR1",
    );
  });

  it.each([
    ["no tag", "Pfiesteria"],
    ["an empty tag", "Pfiesteria-"],
    ["an empty name", "-NA1"],
    ["a name that is too short", "ab-NA1"],
    ["a name that is too long", "abcdefghijklmnopq-NA1"],
    ["a tag that is too long", "Pfiesteria-TOOLONG"],
    ["a tag with symbols", "Pfiesteria-N_1"],
    ["a name with outer spaces", "%20Pfiesteria-NA1"],
    ["a malformed escape", "Pfi%E0steria-NA1"],
  ])("rejects a slug with %s", (_label, slug) => {
    expect(parseRiotIdSlug(slug)).toBeNull();
  });

  it("counts name length in characters, not UTF-16 units", () => {
    // 16 characters, 32 UTF-16 units.
    const name = "😀".repeat(16);
    expect(parseRiotIdSlug(`${name}-NA1`)).toEqual({
      gameName: name,
      tagLine: "NA1",
    });
  });
});

describe("regions", () => {
  it("knows the four regional routes", () => {
    expect(["americas", "europe", "asia", "sea"].every(isRegion)).toBe(true);
    expect(isRegion("na1")).toBe(false);
  });

  it("finds a match's region from its platform, then its ID", () => {
    expect(regionOfMatch("NA1_1", "NA1")).toBe("americas");
    expect(regionOfMatch("EUW1_1", null)).toBe("europe");
    expect(regionOfMatch("kr_1", null)).toBe("asia");
    expect(regionOfMatch("XX9_1", null)).toBeNull();
  });
});

describe("Riot IDs typed in a search box", () => {
  it.each([
    ["Pfiesteria#NA1", { gameName: "Pfiesteria", tagLine: "NA1" }],
    ["  Some Name # euw ", { gameName: "Some Name", tagLine: "euw" }],
    ["Odd#Name#KR1", { gameName: "Odd#Name", tagLine: "KR1" }],
  ])("reads %j", (input, riotId) => {
    expect(parseRiotIdInput(input)).toEqual({ riotId });
  });

  it.each([
    ["", "Enter a Riot ID, like Name#NA1."],
    ["Pfiesteria", "Add the tag, like Name#NA1."],
    ["Pfiesteria#", "Add the tag, like Name#NA1."],
    ["ab#NA1", "Game names are 3 to 16 characters."],
    ["Pfiesteria#TOOLONG", "Tags are 2 to 5 letters or digits."],
    ["Pfiesteria#N_1", "Tags are 2 to 5 letters or digits."],
  ])("explains what is wrong with %j", (input, error) => {
    expect(parseRiotIdInput(input)).toEqual({ error });
  });

  it("names regions for display", () => {
    expect(regionLabel("americas")).toBe("Americas");
    expect(regionLabel("sea")).toBe("SEA");
    expect(regionLabel("mars")).toBe("mars");
  });
});
