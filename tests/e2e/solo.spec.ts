import {
  test,
  expect,
  gotoHome,
  startSoloGame,
  startLocalGame,
  turnBanner,
  shotCounter,
  shootButton,
} from "./helpers";

test.describe("solo / local game E2E", () => {
  test("主页规则面板可打开并关闭", async ({ page }) => {
    await gotoHome(page);
    await page.getByRole("button", { name: "八球规则" }).click();
    const dialog = page.getByRole("dialog", { name: /WPA 八球通用规则/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("组别与合法目标")).toBeVisible();
    await dialog.getByLabel("关闭").click();
    await expect(dialog).toBeHidden();
  });

  test("主页教程面板可打开并关闭", async ({ page }) => {
    await gotoHome(page);
    await page.getByRole("button", { name: "操作教程" }).click();
    const dialog = page.getByRole("dialog", { name: /从第一杆开始/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("瞄准，不要急着出杆")).toBeVisible();
    await dialog.getByLabel("关闭").click();
    await expect(dialog).toBeHidden();
  });

  test("单人进入真实 3D 游戏，canvas 存在，蓄力击球后快照变化", async ({ page }) => {
    await startSoloGame(page);

    // Canvas must exist and be non-zero
    const canvas = page.locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(100);

    // HUD shows the turn banner
    await expect(turnBanner(page)).toContainText("的回合");
    const initialShot = await shotCounter(page).textContent();
    expect(initialShot).toMatch(/第 1 杆/);

    // Wait for the shoot button to be enabled
    const shoot = shootButton(page);
    await expect(shoot).toBeEnabled({ timeout: 10_000 });

    // Hold the charge button, verify percentage appears
    await shoot.hover();
    await page.mouse.down();
    // While holding, the button label switches to a percentage
    await expect(shoot.locator("strong")).toContainText("%", { timeout: 5_000 });
    await page.waitForTimeout(600);
    await page.mouse.up();

    // After release the shot is submitted; wait for the shot counter to advance
    // or the phase banner to change (shot settles asynchronously).
    await expect
      .poll(async () => (await shotCounter(page).textContent()) ?? "", {
        timeout: 20_000,
        message: "shot counter should advance after shooting",
      })
      .not.toBe(initialShot);
  });

  test("本地双人进入真实 3D 游戏，canvas 存在", async ({ page }) => {
    await startLocalGame(page);

    const canvas = page.locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);

    // Both player panels are rendered
    await expect(page.locator(".player-panel")).toHaveCount(2);
    await expect(turnBanner(page)).toContainText("的回合");
  });

  test("Esc 暂停并可继续", async ({ page }) => {
    await startSoloGame(page);

    // Press Esc to open pause menu
    await page.keyboard.press("Escape");
    const pauseDialog = page.getByRole("dialog");
    await expect(pauseDialog).toBeVisible();
    await expect(pauseDialog.getByText("球桌静候你的归来").or(pauseDialog.getByText("需要稍作停留吗？"))).toBeVisible();

    // Resume via "继续对局" / "返回球桌"
    await pauseDialog.getByRole("button", { name: /继续对局|返回球桌/ }).click();
    await expect(pauseDialog).toBeHidden();
    // Game screen still visible
    await expect(page.locator(".game-screen")).toBeVisible();
  });

  test("退出游戏有确认对话框", async ({ page }) => {
    await startSoloGame(page);

    await page.keyboard.press("Escape");
    const pauseDialog = page.getByRole("dialog");
    await expect(pauseDialog).toBeVisible();

    // Click "退出到俱乐部大厅"
    await pauseDialog.getByRole("button", { name: /退出到俱乐部大厅/ }).click();

    // Confirmation appears
    await expect(pauseDialog.getByText("确定离开这张球桌？")).toBeVisible();

    // Cancel first
    await pauseDialog.getByRole("button", { name: "继续对局" }).click();
    await expect(pauseDialog.getByText("确定离开这张球桌？")).toBeHidden();

    // Now confirm exit
    await pauseDialog.getByRole("button", { name: /退出到俱乐部大厅/ }).click();
    await pauseDialog.getByRole("button", { name: /确认离开/ }).click();

    // Back at the home screen
    await expect(page.locator(".start-screen")).toBeVisible();
  });
});
