import { test as base, expect, type Page } from "@playwright/test";

export type { Page, BrowserContext } from "@playwright/test";

/**
 * Extended test that records every pageerror and fails the test if any occurred.
 * Use this `test` instead of the raw one from @playwright/test.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await use(page);
    expect(errors, `Unexpected page errors:\n${errors.join("\n")}`).toHaveLength(0);
  },
});

export { expect };

/** Track page errors on an extra page created inside a test (e.g. second browser context). */
export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

/** Assert collected error array is empty. */
export function expectNoPageErrors(errors: string[], label = "page"): void {
  expect(errors, `Unexpected ${label} errors:\n${errors.join("\n")}`).toHaveLength(0);
}

/* ------------------------------------------------------------------ */
/* Navigation helpers                                                  */
/* ------------------------------------------------------------------ */

/** Navigate to the home / start screen. */
export async function gotoHome(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator(".start-screen")).toBeVisible();
}

/* ------------------------------------------------------------------ */
/* Mode selection helpers                                              */
/* ------------------------------------------------------------------ */

const modeButtonLabels: Record<string, string> = {
  "单人挑战": "开始单人挑战",
  "本地双人": "开始本地双人",
  "房间联机": "创建房间联机",
  "P2P 直连": "创建P2P 直连",
};

/** Click one of the four mode tabs on the start screen and wait for it to become active. */
export async function selectMode(page: Page, mode: "单人挑战" | "本地双人" | "房间联机" | "P2P 直连"): Promise<void> {
  const tab = page.getByRole("tab", { name: new RegExp(mode) });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  // Verify the start button label reflects the chosen mode (confirms state actually changed)
  const expectedLabel = modeButtonLabels[mode];
  if (expectedLabel) {
    await expect(page.locator(".start-match")).toContainText(expectedLabel, { timeout: 5_000 });
  }
}

/** Click the primary start / create / join button. */
export async function clickStart(page: Page): Promise<void> {
  await page.locator(".start-match").click();
}

/* ------------------------------------------------------------------ */
/* Game-flow helpers                                                   */
/* ------------------------------------------------------------------ */

/** Wait until the 3-D game screen with a canvas is visible. */
export async function waitForGameScreen(page: Page): Promise<void> {
  await expect(page.locator(".game-screen")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("canvas")).toBeVisible({ timeout: 20_000 });
}

/** Start a solo (vs AI) game and wait for the 3-D scene. */
export async function startSoloGame(page: Page): Promise<void> {
  await gotoHome(page);
  // solo is the default mode
  await clickStart(page);
  await waitForGameScreen(page);
}

/** Start a local two-player game and wait for the 3-D scene. */
export async function startLocalGame(page: Page): Promise<void> {
  await gotoHome(page);
  await selectMode(page, "本地双人");
  await clickStart(page);
  await waitForGameScreen(page);
}

/* ------------------------------------------------------------------ */
/* HUD / state helpers                                                 */
/* ------------------------------------------------------------------ */

/** Return the text of the turn banner (e.g. "张三 的回合"). */
export function turnBanner(page: Page) {
  return page.locator(".turn-banner strong");
}

/** Return the shot counter small text (e.g. "第 1 杆 · 开球"). */
export function shotCounter(page: Page) {
  return page.locator(".turn-banner small");
}

/** Return the charge / shoot button. */
export function shootButton(page: Page) {
  return page.locator(".shoot-button");
}

/** Return the pause button in the game controls. */
export function pauseButton(page: Page) {
  return page.locator(".pause-button");
}
