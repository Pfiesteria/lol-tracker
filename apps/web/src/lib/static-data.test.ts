import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStaticData,
  EMPTY_STATIC_DATA,
  getStaticData,
  type DDragonFiles,
} from "./static-data";

// Trimmed copies of DataDragon's files.
const files: Required<DDragonFiles> = {
  versions: ["16.24.1", "16.23.1"],
  champions: {
    data: {
      MonkeyKing: {
        key: "62",
        name: "Wukong",
        image: { full: "MonkeyKing.png" },
      },
    },
  },
  spells: {
    data: {
      SummonerFlash: {
        key: "4",
        name: "Flash",
        image: { full: "SummonerFlash.png" },
      },
    },
  },
  runes: [
    {
      id: 8100,
      name: "Domination",
      icon: "perk-images/Styles/7200_Domination.png",
      slots: [
        {
          runes: [
            {
              id: 8112,
              name: "Electrocute",
              icon: "perk-images/Styles/Domination/Electrocute/Electrocute.png",
            },
          ],
        },
      ],
    },
  ],
  items: { data: { "3089": { name: "Rabadon's Deathcap" } } },
};

describe("buildStaticData", () => {
  it("keys everything by Riot's numeric IDs", () => {
    expect(buildStaticData(files)).toEqual({
      versions: ["16.24.1", "16.23.1"],
      champions: { 62: { name: "Wukong", image: "MonkeyKing.png" } },
      spells: { 4: { name: "Flash", image: "SummonerFlash.png" } },
      runes: {
        8100: {
          name: "Domination",
          image: "perk-images/Styles/7200_Domination.png",
        },
        8112: {
          name: "Electrocute",
          image: "perk-images/Styles/Domination/Electrocute/Electrocute.png",
        },
      },
      items: { 3089: "Rabadon's Deathcap" },
    });
  });

  it("leaves out files that didn't load", () => {
    const data = buildStaticData({ versions: ["16.24.1"] });
    expect(data).toEqual({ ...EMPTY_STATIC_DATA, versions: ["16.24.1"] });
  });
});

describe("getStaticData", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const respond = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  it("loads the newest version's files", async () => {
    const fetch = vi.fn((url: string) => {
      if (url.endsWith("/api/versions.json")) return respond(files.versions);
      if (url.endsWith("/champion.json")) return respond(files.champions);
      if (url.endsWith("/summoner.json")) return respond(files.spells);
      if (url.endsWith("/runesReforged.json")) return respond(files.runes);
      return respond(files.items);
    });
    vi.stubGlobal("fetch", fetch);

    const data = await getStaticData();

    expect(data.champions[62].name).toBe("Wukong");
    expect(fetch).toHaveBeenCalledWith(
      "https://ddragon.leagueoflegends.com/cdn/16.24.1/data/en_US/champion.json",
      expect.objectContaining({ next: { revalidate: 86400 } }),
    );
  });

  it("returns empty data when DataDragon is unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("fetch failed"))),
    );

    await expect(getStaticData()).resolves.toEqual(EMPTY_STATIC_DATA);
  });

  it("gives up on a request that hangs after 5 seconds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Stands in for the timeout's signal, so the test needn't wait 5s.
    const timeout = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeout.signal);
    // Never answers; rejects only when its signal aborts.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason),
            );
          }),
      ),
    );

    const data = getStaticData();
    timeout.abort(new DOMException("Timed out", "TimeoutError"));

    await expect(data).resolves.toEqual(EMPTY_STATIC_DATA);
    expect(timeoutSpy).toHaveBeenCalledWith(5_000);
  });

  it("keeps what loaded when one file fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/api/versions.json")) return respond(files.versions);
        if (url.endsWith("/champion.json")) return respond(files.champions);
        return respond({ error: "unavailable" }, 503);
      }),
    );

    const data = await getStaticData();

    expect(data.champions[62].name).toBe("Wukong");
    expect(data.items).toEqual({});
  });
});
