import { describe, expect, it } from "vitest";
import { profileIconUrl } from "./icons";

describe("icons", () => {
  it("finds a profile icon on DataDragon", () => {
    expect(profileIconUrl("16.24.1", 4568)).toBe(
      "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/profileicon/4568.png",
    );
    expect(profileIconUrl("16.24.1", 0)).toBe(
      "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/profileicon/0.png",
    );
  });
});
