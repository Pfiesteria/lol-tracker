import { describe, expect, it } from "vitest";
import { queueName } from "./queues";

describe("queueName", () => {
  it.each([
    [420, "Ranked Solo/Duo"],
    [400, "Normal Draft"],
    [480, "Swiftplay"],
    [890, "Co-op vs. AI"],
    [1700, "Arena"],
    [1750, "Arena"],
  ])("names queue %i %s", (queueId, name) => {
    expect(queueName(queueId)).toBe(name);
  });

  it("falls back to the game mode for a queue it doesn't know", () => {
    expect(queueName(710, "CLASSIC")).toBe("Summoner's Rift");
    expect(queueName(9999, "CHERRY")).toBe("Arena");
  });

  it("falls back to the queue number when the mode is unknown too", () => {
    expect(queueName(9999, "NEWMODE")).toBe("Queue 9999");
    expect(queueName(null)).toBe("Unknown Queue");
  });
});
