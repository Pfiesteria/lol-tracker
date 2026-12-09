import { describe, expect, it } from "vitest";
import {
  formatCompact,
  formatDuration,
  formatNumber,
  formatRelativeTime,
  formatTimeAgo,
  kdaRatio,
  ordinal,
  toPossessive,
} from "./format";

const now = Date.parse("2026-12-09T12:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;

describe("format", () => {
  it("formats durations", () => {
    expect(formatDuration(1845)).toBe("30m 45s");
    expect(formatDuration(65)).toBe("1m 05s");
    expect(formatDuration(null)).toBe("Unknown duration");
  });

  it("says how long ago a sync was", () => {
    expect(formatTimeAgo(ago(30_000), now)).toBe("just now");
    expect(formatTimeAgo(ago(5 * MIN), now)).toBe("5 min ago");
    expect(formatTimeAgo(ago(3 * 60 * MIN), now)).toBe("3 h ago");
    expect(formatTimeAgo(ago(24 * 60 * MIN), now)).toBe("1 day ago");
    expect(formatTimeAgo(ago(50 * 60 * MIN), now)).toBe("2 days ago");
  });

  it("says how long ago a game was, briefly", () => {
    expect(formatRelativeTime(ago(5 * MIN), now)).toBe("5m ago");
    expect(formatRelativeTime(ago(3 * 60 * MIN), now)).toBe("3h ago");
    expect(formatRelativeTime(ago(49 * 60 * MIN), now)).toBe("2d ago");
    expect(formatRelativeTime(null, now)).toBe("Unknown time");
  });

  it("computes KDA, using kills plus assists with no deaths", () => {
    expect(kdaRatio(5, 2, 7)).toBe("6.00");
    expect(kdaRatio(4, 0, 6)).toBe("10.00");
    expect(kdaRatio(0, 3, 1)).toBe("0.33");
  });

  it("formats figures Riot may not have reported", () => {
    expect(formatNumber(12345)).toBe("12,345");
    expect(formatNumber(null)).toBe("–");
    expect(formatCompact(15_300)).toBe("15.3k");
    expect(formatCompact(950)).toBe("950");
    expect(formatCompact(null)).toBe("–");
  });

  it("forms possessives", () => {
    expect(toPossessive("Ahri")).toBe("Ahri's");
    expect(toPossessive("Zeus")).toBe("Zeus'");
  });

  it.each([
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [22, "22nd"],
  ])("writes %i as %s", (n, text) => {
    expect(ordinal(n)).toBe(text);
  });
});
