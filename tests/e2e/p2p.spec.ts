import { test, expect, trackPageErrors, expectNoPageErrors, waitForGameScreen, type Page } from "./helpers";
import type { BrowserContext } from "@playwright/test";

async function prepareOnline(page: Page, modeTab: "P2P 直连") {
  await page.goto("/");
  await expect(page.locator(".start-screen")).toBeVisible();
  await page.locator(".mode-tabs button", { hasText: modeTab }).click();
}

async function createRoom(page: Page, playerName: string): Promise<string> {
  await prepareOnline(page, "P2P 直连");
  await page.getByLabel("你的玩家名").fill(playerName);
  await page.locator(".start-match").click();
  await expect(page.locator(".lobby-screen")).toBeVisible({ timeout: 15_000 });
  const code = (await page.locator(".room-code-display strong").textContent())?.trim() ?? "";
  expect(code.length).toBeGreaterThanOrEqual(4);
  return code;
}

async function joinRoom(page: Page, playerName: string, roomCode: string) {
  await prepareOnline(page, "P2P 直连");
  await page.getByLabel("你的玩家名").fill(playerName);
  await page.locator(".room-action button", { hasText: "加入房间" }).click();
  await page.locator(".room-code-input").fill(roomCode);
  await page.locator(".start-match").click();
  await expect(page.locator(".lobby-screen")).toBeVisible({ timeout: 15_000 });
}

test.describe("P2P E2E", () => {
  test("创建/加入 P2P 房间，同步或明确 WS 中继回退", async ({ browser }) => {
    const ctx1: BrowserContext = await browser.newContext();
    const ctx2: BrowserContext = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const errors1 = trackPageErrors(page1);
    const errors2 = trackPageErrors(page2);

    try {
      // Host creates room
      const roomCode = await createRoom(page1, "房主甲");
      expect(roomCode).toMatch(/^[A-Z0-9]{4,8}$/);

      // Guest joins
      await joinRoom(page2, "访客乙", roomCode);

      // Wait for game screen on both — either via DataChannel (direct P2P)
      // or via explicit WS relay fallback. The lobby shows a relay notice
      // when fallback happens; either way the game must reach "game" state.
      await waitForGameScreen(page1);
      await waitForGameScreen(page2);

      // Verify the network label reflects the actual transport
      const badge1 = page1.locator(".network-badge");
      await expect(badge1).toBeVisible({ timeout: 15_000 });
      const label1 = (await badge1.textContent()) ?? "";
      // Must be either direct or relay — not blank
      expect(label1).toMatch(/P2P/);

      // If WS relay fallback happened, the lobby would have shown a relay-notice.
      // In-game the badge reads "P2P · WS 中继"; direct reads "P2P · 直连".
      // Both are acceptable; we assert the game state is synced.
      const shot1 = await page1.locator(".turn-banner small").textContent();
      const shot2 = await page2.locator(".turn-banner small").textContent();
      expect(shot1).toBe(shot2);

      // The non-host (guest) shoot button should be disabled on guest's turn
      // (host is seat 0 and goes first).
      await expect(page2.locator(".shoot-button")).toBeDisabled();

      // If relay was used, we should NOT silently skip — verify the explicit fallback message
      if (label1.includes("中继")) {
        // Relay mode is explicitly surfaced to the user — this is acceptable
        expect(label1).toContain("WS 中继");
      }

      expectNoPageErrors(errors1, "P2P host");
      expectNoPageErrors(errors2, "P2P guest");
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
