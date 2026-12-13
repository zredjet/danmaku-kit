import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { build, createServer } from "vite";

import { readDump, readReplay, waitForLifecycle } from "./support.ts";

const configFile = fileURLToPath(new URL("../../lumen-tide/vite.config.ts", import.meta.url));

async function startLumenTide(page: Page): Promise<void> {
  await expect(page).toHaveTitle("Lumen Tide");
  await expect(page.locator(".hud-banner-title")).toHaveText("LUMEN TIDE", { timeout: 30_000 });
  await expect(page.locator(".stage-root canvas")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".hud-score")).toHaveText(/^SCORE \d+$/);
  await expect(page.locator(".hud-banner")).toBeHidden();
  await expect(page.locator(".hud-status")).toBeHidden();
  await expect(page.locator(".hud-graze")).toBeHidden();
}

test("plays Lumen Tide with its own assets, stage, player and basic controls", async ({ page }, testInfo) => {
  const server = await createServer({
    configFile,
    logLevel: "silent",
    cacheDir: testInfo.outputPath(".vite"),
    server: { host: "127.0.0.1", port: 4192, strictPort: false },
  });
  try {
    await server.listen();
    await page.goto(`${server.resolvedUrls!.local[0]!}?seed=moonpool`);
    await waitForLifecycle(page, "title");
    expect((await readDump(page)).assetStatus).toBe("ready");
    await startLumenTide(page);
    await waitForLifecycle(page, "playing");
    await page.keyboard.press("KeyX");
    await page.keyboard.press("KeyC");
    await page.keyboard.down("KeyZ");
    await expect.poll(async () => (await readDump(page)).entityCounts.playerShot).toBeGreaterThan(0);
    await page.keyboard.up("KeyZ");
    const { state, inputs } = await readReplay(page);
    expect(state).toMatchObject({ stageId: "stage.moonpool", playerId: "player.skiff", enabledFeatures: [] });
    const actions = inputs.flatMap(({ held, pressed, released }) => [...held, ...pressed, ...released]);
    expect([...new Set(actions)]).toEqual(["shot"]);
  } finally {
    await server.close();
  }
});

test("launches the Lumen Tide production build offline from a local file", async ({ page }, testInfo) => {
  const outDir = testInfo.outputPath("dist");
  await build({ configFile, mode: "production", build: { outDir }, logLevel: "silent" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => errors.push(request.url()));
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(outDir, "index.html")).href);
  await startLumenTide(page);
  expect(new URL(page.url()).protocol).toBe("file:");
  expect(await page.evaluate(() => "__DANMAKU_KIT_DEBUG_STATE__" in window || "__DANMAKU_KIT_DEBUG_REPLAY__" in window)).toBe(false);
  await page.keyboard.press("KeyP");
  await expect(page.locator(".hud-banner-title")).toHaveText("PAUSED");
  expect(errors).toEqual([]);
});
