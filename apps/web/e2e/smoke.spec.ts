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

const matchCards = (page: Page) => page.locator("button[aria-expanded]");
// Player rows of the scoreboard in the expanded match card.
const scoreboardRows = (page: Page) =>
  page.locator('div:has(> button[aria-expanded="true"]) tbody tr');

test("the home page shows the search form", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "League of Legends Tracker" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Search Account" }),
  ).toBeVisible();
});

test("the player page shows stats and games", async ({ page }) => {
  await page.goto(PLAYER_PATH);

  await expect(page).toHaveTitle("Player1#TAG · LoL Tracker");
  await expect(
    page.getByRole("heading", { name: /Player1's stats/ }),
  ).toBeVisible();
  await expect(page.getByText("75%")).toBeVisible(); // 3 wins, 1 loss
  await expect(matchCards(page)).toHaveCount(4);
  await expect(page.getByText("Showing 4 of 4 matches")).toBeVisible();
});

test("expanding a game shows its scoreboard", async ({ page }, testInfo) => {
  await page.goto(PLAYER_PATH);
  const ranked = matchCards(page).first(); // NA1_1003
  await ranked.click();
  await expect(ranked).toHaveAttribute("aria-expanded", "true");

  await expect(page.getByText("Blue side")).toBeVisible();
  await expect(page.getByText("Red side")).toBeVisible();
  // Ten players, the tracked one highlighted.
  await expect(scoreboardRows(page)).toHaveCount(10);
  await expect(
    scoreboardRows(page).and(page.locator(".bg-amber-100\\/80")),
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
  await page.goto(PLAYER_PATH);

  await matchCards(page).nth(1).click(); // NA1_1002, Arena
  for (const place of ["1st", "2nd", "3rd", "4th", "5th", "6th"]) {
    await expect(page.getByText(`${place} place`)).toBeVisible();
  }
  await expect(scoreboardRows(page)).toHaveCount(18);

  await matchCards(page).nth(2).click(); // NA1_1001, against bots
  await expect(scoreboardRows(page)).toHaveCount(10);
  await expect(page.getByText("Bot", { exact: true })).toHaveCount(5);
});

test("the match page shows the game on its own", async ({ page }, testInfo) => {
  await page.goto(PLAYER_PATH);
  await matchCards(page).first().click();
  await page.getByRole("link", { name: "Open match page →" }).click();

  await expect(page).toHaveURL("/matches/NA1_1003?player=Player1-TAG");
  await expect(page.getByText("Blue side")).toBeVisible();
  await expect(page.locator("tbody tr.bg-amber-100\\/80")).toHaveCount(1);

  await page.screenshot({
    path: testInfo.outputPath("match-page.png"),
    fullPage: true,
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
