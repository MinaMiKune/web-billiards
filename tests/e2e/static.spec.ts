import { test, expect, gotoHome, selectMode, clickStart, waitForGameScreen, trackPageErrors, expectNoPageErrors } from "./helpers";

test.describe("static / no-LAN-server E2E", () => {
  test("阻断 8080 后单人游戏正常", async ({ page, context }) => {
    const errors = trackPageErrors(page);
    // Block every request to the LAN server
    await context.route("**localhost:8080**", (route) => route.abort());
    await context.route("**127.0.0.1:8080**", (route) => route.abort());

    await gotoHome(page);
    // solo is default
    await clickStart(page);
    await waitForGameScreen(page);

    // Verify canvas and HUD
    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator(".turn-banner strong")).toContainText("的回合");
    await expect(page.locator(".shoot-button")).toBeEnabled({ timeout: 10_000 });

    expectNoPageErrors(errors, "static solo");
  });

  test("阻断 8080 后本地双人游戏正常", async ({ page, context }) => {
    const errors = trackPageErrors(page);
    await context.route("**localhost:8080**", (route) => route.abort());
    await context.route("**127.0.0.1:8080**", (route) => route.abort());

    await gotoHome(page);
    await selectMode(page, "本地双人");
    await clickStart(page);
    await waitForGameScreen(page);

    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator(".player-panel")).toHaveCount(2);
    await expect(page.locator(".shoot-button")).toBeEnabled({ timeout: 10_000 });

    expectNoPageErrors(errors, "static local");
  });
});
