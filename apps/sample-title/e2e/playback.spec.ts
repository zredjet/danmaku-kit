import { expect, test } from "@playwright/test";

import { readDump, readReplay, startStage, waitForLifecycle, waitForTicks } from "./support.ts";

test("plays a completed stage from its result and title, pausing and ignoring live gameplay input", async ({ page }) => {
  test.setTimeout(120_000);
  const banner = page.locator(".hud-banner-title");
  const detail = page.locator(".hud-banner-detail");
  const label = page.locator(".hud-replay");

  await startStage(page, "replay");
  await page.keyboard.press("KeyX");
  await waitForLifecycle(page, "gameOver");
  await expect(detail).toContainText("V to replay");
  const live = await readReplay(page);
  expect(live.inputs.some((input) => input.pressed.includes("bomb"))).toBe(true);
  expect(live.state.state.stageStatus).toBe("gameOver");

  // 結果画面から再生し、停止中にタイトルに戻る。途中で打ち切った再生は元の記録を上書きしない。
  await page.keyboard.press("KeyV");
  await waitForLifecycle(page, "replayPlayback");
  await expect(label).toContainText("REPLAY");
  await page.keyboard.press("KeyP");
  await waitForLifecycle(page, "paused");
  await expect(banner).toHaveText("REPLAY PAUSED");
  await page.keyboard.press("Enter");
  await waitForLifecycle(page, "title");
  await expect(detail).toContainText("V to replay");

  await page.keyboard.press("KeyV");
  await waitForLifecycle(page, "replayPlayback");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("KeyC");
  await waitForTicks(page, 5);
  await page.keyboard.up("ArrowRight");
  await page.keyboard.press("Escape");
  await waitForLifecycle(page, "paused");
  const paused = await readDump(page);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect((await readDump(page)).tick).toBe(paused.tick);
  await page.keyboard.press("KeyP");
  await waitForLifecycle(page, "replayPlayback");
  await waitForLifecycle(page, "gameOver");
  await expect(label).toBeHidden();
  await expect(banner).toHaveText("REPLAY · GAME OVER");
  expect(await readReplay(page)).toEqual(live);

  await page.keyboard.press("Enter");
  await waitForLifecycle(page, "title");
  await expect(banner).toHaveText("DANMAKU KIT");

  // production build と同じく、window に検査用の関数がない状態でも UI だけで再生と中断ができる。
  await page.evaluate(() => {
    delete window.__DANMAKU_KIT_DEBUG_STATE__;
    delete window.__DANMAKU_KIT_DEBUG_REPLAY__;
  });
  await page.keyboard.press("KeyV");
  await expect(label).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(banner).toHaveText("DANMAKU KIT");
});
