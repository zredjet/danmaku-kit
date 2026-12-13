import { expect, test } from "@playwright/test";

import { digestSerializedState, runHeadlessReplay, serializedStateDigest } from "../src/test-support/headless-replay.ts";
import { loadSampleTitleGame } from "../src/test-support/sample-title-game.ts";
import { readDump, readReplay, startStage, waitForLifecycle, waitForTicks } from "./support.ts";

test("switches color and uses one bomb while held, matching the recorded actions and headless state", async ({ page }) => {
  await startStage(page, "defense");
  const bomb = page.locator(".hud-bomb");
  const affinity = page.locator(".hud-affinity");
  await expect(bomb).toHaveText("[X] BOMB 3");
  await expect(affinity).toHaveText("[C] BLUE");
  await expect(page.locator(".hud-rank")).toHaveText("RANK 1.00");
  await page.keyboard.press("KeyC");
  await expect(affinity).toHaveText("[C] RED");

  // wave 1 の狙い弾を消す。ボムを押し続け、停止を挟んで複数 tick 進んでも 1 個だけ減る。
  await expect.poll(async () => (await readDump(page)).entityCounts.enemyBullet).toBeGreaterThan(0);
  await page.keyboard.down("KeyX");
  await expect(bomb).toHaveText("[X] BOMB 2 · GUARD");
  await waitForTicks(page, 5);
  await page.keyboard.up("KeyX");
  await page.keyboard.press("KeyP");
  await waitForLifecycle(page, "paused");
  await expect(bomb).toContainText("BOMB 2");
  expect((await readDump(page)).entityCounts.enemyBullet).toBe(0);

  const record = await readReplay(page);
  const { frames, session } = runHeadlessReplay(await loadSampleTitleGame(), record.stage, record.inputs);
  const events = frames.flatMap((frame) => frame.events);
  expect(events.filter((event) => event.type === "affinitySwitched")).toHaveLength(1);
  expect(events.filter((event) => event.type === "bombUsed")).toHaveLength(1);
  expect(events.some((event) => event.type === "bulletsCleared")).toBe(true);
  const rank = frames.at(-1)!.state.features!.rank!;
  expect(rank).toBeLessThan(1);
  await expect(page.locator(".hud-rank")).toHaveText(`RANK ${rank.toFixed(2)}`);
  expect(serializedStateDigest(session)).toBe(digestSerializedState(record.state));
});
