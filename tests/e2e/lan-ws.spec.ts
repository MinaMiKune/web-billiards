import { test, expect, trackPageErrors, expectNoPageErrors, waitForGameScreen, type Page } from "./helpers";
import type { BrowserContext } from "@playwright/test";

/** Helper: navigate to home and select the given LAN mode tab. */
async function prepareOnline(page: Page, modeTab: "房间联机" | "P2P 直连") {
  await page.goto("/");
  await expect(page.locator(".start-screen")).toBeVisible();
  await page.locator(".mode-tabs button", { hasText: modeTab }).click();
}

/** Create a room and return the room code. */
async function createRoom(page: Page, playerName: string, modeTab: "房间联机" | "P2P 直连"): Promise<string> {
  await prepareOnline(page, modeTab);
  // Set player name
  await page.getByLabel("你的玩家名").fill(playerName);
  // Default action is "create"
  await page.locator(".start-match").click();
  // Wait for lobby
  await expect(page.locator(".lobby-screen")).toBeVisible({ timeout: 15_000 });
  // Read the room code
  const code = (await page.locator(".room-code-display strong").textContent())?.trim() ?? "";
  expect(code.length).toBeGreaterThanOrEqual(4);
  return code;
}

/** Join a room by code. */
async function joinRoom(page: Page, playerName: string, roomCode: string, modeTab: "房间联机" | "P2P 直连") {
  await prepareOnline(page, modeTab);
  await page.getByLabel("你的玩家名").fill(playerName);
  // Click "加入房间"
  await page.locator(".room-action button", { hasText: "加入房间" }).click();
  await page.locator(".room-code-input").fill(roomCode);
  await page.locator(".start-match").click();
  await expect(page.locator(".lobby-screen")).toBeVisible({ timeout: 15_000 });
}

test.describe("LAN WebSocket E2E", () => {
  test("创建/加入 WS 房间，游戏同步，越权回合不可操作", async ({ browser }) => {
    const ctx1: BrowserContext = await browser.newContext();
    const ctx2: BrowserContext = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const errors1 = trackPageErrors(page1);
    const errors2 = trackPageErrors(page2);

    try {
      // Player 1 creates room
      const roomCode = await createRoom(page1, "测试甲", "房间联机");
      expect(roomCode).toMatch(/^[A-Z0-9]{4,8}$/);

      // Player 2 joins
      await joinRoom(page2, "测试乙", roomCode, "房间联机");

      // Both should reach the game screen (server auto-starts when both seats filled)
      await waitForGameScreen(page1);
      await waitForGameScreen(page2);

      // Verify both pages show the same game state (same shot counter text)
      const shot1 = await page1.locator(".turn-banner small").textContent();
      const shot2 = await page2.locator(".turn-banner small").textContent();
      expect(shot1).toBe(shot2);

      // Determine whose turn it is from the HUD
      const turnText = await page1.locator(".turn-banner strong").textContent();
      expect(turnText).toContain("的回合");

      // The non-current player's shoot button must be disabled (越权不可操作)
      // Player 1 (creator / seat 0) always goes first in 8-ball.
      // So page2 (joiner) shoot button should be disabled.
      const shoot2 = page2.locator(".shoot-button");
      await expect(shoot2).toBeDisabled();

      // Page1 shoot button should be enabled (it's their turn)
      const shoot1 = page1.locator(".shoot-button");
      await expect(shoot1).toBeEnabled({ timeout: 10_000 });

      expectNoPageErrors(errors1, "WS host");
      expectNoPageErrors(errors2, "WS guest");
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test("暂停协商：请求、同意、恢复", async ({ browser }) => {
    const ctx1: BrowserContext = await browser.newContext();
    const ctx2: BrowserContext = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const errors1 = trackPageErrors(page1);
    const errors2 = trackPageErrors(page2);

    try {
      const roomCode = await createRoom(page1, "甲君", "房间联机");
      await joinRoom(page2, "乙君", roomCode, "房间联机");
      await waitForGameScreen(page1);
      await waitForGameScreen(page2);

      // Player 1 opens pause menu via Esc (sends pauseRequest)
      await page1.keyboard.press("Escape");
      await expect(page1.getByRole("dialog")).toBeVisible();

      // Player 2 should receive the pause request dialog
      const pauseReq = page2.getByRole("dialog");
      await expect(pauseReq).toBeVisible({ timeout: 10_000 });
      await expect(pauseReq.getByText(/希望暂停对局/)).toBeVisible({ timeout: 10_000 });

      // Player 2 accepts
      await pauseReq.getByRole("button", { name: /同意暂停/ }).click();

      // Both should now show "对局暂停"
      await expect(page1.locator(".turn-banner strong")).toContainText("对局暂停", { timeout: 10_000 });
      await expect(page2.locator(".turn-banner strong")).toContainText("对局暂停", { timeout: 10_000 });

      // Player 1 resumes
      const pauseDialog1 = page1.getByRole("dialog");
      await expect(pauseDialog1).toBeVisible();
      await pauseDialog1.getByRole("button", { name: /继续/ }).click();

      // Game should resume (turn banner no longer shows "对局暂停")
      await expect(page1.locator(".turn-banner strong")).not.toContainText("对局暂停", { timeout: 10_000 });

      expectNoPageErrors(errors1, "WS pause host");
      expectNoPageErrors(errors2, "WS pause guest");
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
