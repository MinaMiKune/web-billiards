import { test, expect, gotoHome, selectMode, clickStart, waitForGameScreen, trackPageErrors, expectNoPageErrors } from "./helpers";

// Use a mobile viewport with touch support
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

test.describe("mobile touch E2E", () => {
  test("390x844 主页无横向溢出，本地双人可进入游戏", async ({ page }) => {
    await gotoHome(page);

    // Check no horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "page should not overflow horizontally").toBeLessThanOrEqual(1);

    // Start local 2-player game via touch
    await selectMode(page, "本地双人");
    await clickStart(page);
    await waitForGameScreen(page);

    // Canvas present
    await expect(page.locator("canvas")).toBeVisible();
  });

  test("横竖屏切换后 canvas 与控制仍在", async ({ page }) => {
    await gotoHome(page);
    await selectMode(page, "本地双人");
    await clickStart(page);
    await waitForGameScreen(page);

    // Portrait → landscape
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator(".game-controls")).toBeVisible();

    // Landscape → portrait
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator(".game-controls")).toBeVisible();
    await expect(page.locator(".shoot-button")).toBeVisible();
  });

  test("pointer 取消不产生 pageerror", async ({ page }) => {
    const errors = trackPageErrors(page);

    await gotoHome(page);
    await selectMode(page, "本地双人");
    await clickStart(page);
    await waitForGameScreen(page);

    // Simulate pointerdown on the canvas then cancel
    await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!canvas) throw new Error("canvas not found");
      const opts = { pointerId: 1, bubbles: true, cancelable: true, clientX: 200, clientY: 300, pointerType: "touch" };
      canvas.dispatchEvent(new PointerEvent("pointerdown", opts));
      canvas.dispatchEvent(new PointerEvent("pointercancel", opts));
    });

    // Also simulate lostpointercapture
    await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!canvas) return;
      canvas.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 1, bubbles: true }));
    });

    // Give the app a moment to process
    await page.waitForTimeout(500);
    expectNoPageErrors(errors, "mobile pointer-cancel");
  });
});
