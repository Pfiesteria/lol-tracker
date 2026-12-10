// Smoke test of the Docker-built app with the seeded player (see
// apps/api/test/fixtures/games.ts): Player1#TAG, four games.
import { expect, test, type Page } from "@playwright/test";

const PLAYER_PATH = "/players/americas/Player1-TAG";

// Collects console errors and uncaught exceptions, such as a React hydration
// mismatch. Images DataDragon doesn't have (the fixtures use made-up
// champion IDs) are left out, as are failures a test expects.
let expectedFailures: string[];
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const { url } = message.location();
    if (url.includes("ddragon.leagueoflegends.com")) return;
    if (expectedFailures.some((path) => url.endsWith(path))) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

let errors: string[];
test.beforeEach(({ page }) => {
  expectedFailures = [];
  errors = watchErrors(page);
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

// The match list's cards; each is an article whose button expands it.
const matchCards = (page: Page) => page.locator("article > button[aria-expanded]");
// Player rows of the scoreboard in the expanded match card.
const scoreboardRows = (page: Page) =>
  page.locator('article:has(> button[aria-expanded="true"]) tbody tr');

// Opens the seeded player's page, which puts them on this browser's home page.
async function openPlayer(page: Page) {
  await page.goto(PLAYER_PATH);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Player1 #TAG",
  );
}

test("the home page invites you to track a player", async ({
  page,
}, testInfo) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Track your first player" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Track player" })).toBeVisible();
  await expect(
    page.getByText("Games from your tracked players will show up here."),
  ).toBeVisible();
  // The header search is on every page.
  await expect(page.getByRole("button", { name: "Search" })).toBeVisible();

  // A Riot ID without a tag is caught before asking the API.
  await page.getByPlaceholder("Game name#TAG").fill("Player1");
  await page.getByRole("button", { name: "Track player" }).click();
  // (Next.js has its own, empty, alert for route changes.)
  await expect(
    page.getByRole("alert").filter({ hasText: "Add the tag, like Name#NA1." }),
  ).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("home-empty.png"),
    fullPage: true,
  });
});

test("a player you open is on the home page", async ({ page }, testInfo) => {
  await openPlayer(page);
  await page.getByRole("link", { name: "LoL Tracker" }).click();

  await expect(page).toHaveURL("/");
  const card = page.getByRole("link", { name: /Player1#TAG.*75%.*3W 1L/ });
  await expect(card).toHaveAttribute("href", PLAYER_PATH);
  await expect(page.getByText("1 player ·")).toBeVisible();

  // Their games, newest first, each linking to its match page.
  const games = page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Queue" }) })
    .locator("tbody tr");
  await expect(games).toHaveCount(4);
  await expect(
    games.first().getByRole("link", { name: "Victory" }),
  ).toHaveAttribute("href", "/matches/NA1_1003?player=Player1-TAG");
  await expect(games.last().getByRole("link", { name: "Defeat" })).toHaveAttribute(
    "href",
    "/matches/NA1_1000?player=Player1-TAG",
  );

  await page.screenshot({
    path: testInfo.outputPath("home-players.png"),
    fullPage: true,
  });

  // Removing the player brings back the empty home page.
  await page
    .getByRole("button", { name: "Remove Player1#TAG from your players" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Track your first player" }),
  ).toBeVisible();
});

test("the player page shows stats and games", async ({ page }) => {
  await openPlayer(page);

  await expect(page).toHaveTitle("Player1#TAG · LoL Tracker");
  await expect(
    page.getByRole("img", { name: "Win rate 75%: 3 wins, 1 loss" }),
  ).toBeVisible();
  await expect(matchCards(page)).toHaveCount(4);
  await expect(page.getByText("Showing 4 of 4")).toBeVisible();
  // Two champions: three wins on one, a loss on the other.
  await expect(
    page
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "W / L" }) })
      .locator("tbody tr"),
  ).toHaveCount(2);
});

test("expanding a game shows its scoreboard", async ({ page }, testInfo) => {
  await openPlayer(page);
  const ranked = matchCards(page).first(); // NA1_1003
  await ranked.click();
  await expect(ranked).toHaveAttribute("aria-expanded", "true");

  await expect(page.getByRole("heading", { name: "Blue team" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Red team" })).toBeVisible();
  // Ten players, the tracked one highlighted.
  await expect(scoreboardRows(page)).toHaveCount(10);
  await expect(
    scoreboardRows(page).and(page.locator("[data-highlighted]")),
  ).toHaveCount(1);
  // Other players link to their pages.
  await expect(page.getByRole("link", { name: "Player2#TAG" })).toHaveAttribute(
    "href",
    "/players/americas/Player2-TAG",
  );

  await page.screenshot({
    path: testInfo.outputPath("player-page.png"),
    fullPage: true,
  });
});

test("Arena and bot games have their own scoreboards", async ({ page }) => {
  await openPlayer(page);

  await matchCards(page).nth(1).click(); // NA1_1002, Arena
  for (const place of ["1st", "2nd", "3rd", "4th", "5th", "6th"]) {
    await expect(
      page.getByRole("heading", { name: `${place} place` }),
    ).toBeVisible();
  }
  await expect(scoreboardRows(page)).toHaveCount(18);

  await matchCards(page).nth(2).click(); // NA1_1001, against bots
  await expect(scoreboardRows(page)).toHaveCount(10);
  await expect(page.getByText("Bot", { exact: true })).toHaveCount(5);
});

test("the match page shows the game on its own", async ({ page }, testInfo) => {
  await openPlayer(page);
  await matchCards(page).first().click();
  await page.getByRole("link", { name: "Open match page →" }).click();

  await expect(page).toHaveURL("/matches/NA1_1003?player=Player1-TAG");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Victory");
  await expect(page.getByRole("heading", { name: "Your game" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Blue team" })).toBeVisible();
  await expect(page.locator("tbody tr[data-highlighted]")).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: "Back to Player1#TAG" }),
  ).toHaveAttribute("href", PLAYER_PATH);

  await page.screenshot({
    path: testInfo.outputPath("match-page.png"),
    fullPage: true,
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // The page itself never scrolls sideways; wide tables scroll in their box.
  async function expectNoSidewaysScroll(page: Page) {
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(390);
  }

  test("every page fits the screen", async ({ page }, testInfo) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Track your first player" }),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({
      path: testInfo.outputPath("phone-home-empty.png"),
      fullPage: true,
    });

    await openPlayer(page);
    await matchCards(page).first().click();
    await expect(scoreboardRows(page)).toHaveCount(10);
    await expectNoSidewaysScroll(page);
    await page.screenshot({
      path: testInfo.outputPath("phone-player-page.png"),
      fullPage: true,
    });

    await page.getByRole("link", { name: "Open match page →" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Victory");
    await expectNoSidewaysScroll(page);
    await page.screenshot({
      path: testInfo.outputPath("phone-match-page.png"),
      fullPage: true,
    });

    await page.getByRole("link", { name: "LoL Tracker" }).click();
    await expect(page.getByRole("link", { name: /Player1#TAG.*75%/ })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({
      path: testInfo.outputPath("phone-home-players.png"),
      fullPage: true,
    });
  });
});

test("old dashboard links redirect to the player page", async ({
  page,
  request,
}) => {
  const lookup = await request.get(
    "/api/accounts/lookup?gameName=Player1&tagLine=TAG",
  );
  expect(lookup.ok()).toBe(true);
  const { id } = (await lookup.json()) as { id: string };

  await page.goto(`/dashboard/${id}`);

  await expect(page).toHaveURL(PLAYER_PATH);
});

test("an unknown match shows the not-found page", async ({ page }) => {
  // The browser logs the page's own 404.
  expectedFailures.push("/matches/NA1_999");
  const response = await page.goto("/matches/NA1_999");

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
});
