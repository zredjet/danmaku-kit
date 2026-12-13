import { copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { expect, test } from "@playwright/test";
import { build } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));

test("guides an unbuilt file launch and plays from both production HTML entry points offline", async ({ page }, testInfo) => {
  // 開発者の dist は触らず、ソースとビルド結果の配置をテスト専用の directory に再現する。
  const source = testInfo.outputPath("index.html");
  const outDir = testInfo.outputPath("dist");
  await copyFile(path.join(root, "index.html"), source);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(source).href);
  await expect(page.getByText("npm run build")).toBeVisible();

  // ビルド前の dist 探索だけは失敗してよい。
  page.on("requestfailed", (request) => errors.push(`${request.url()} ${request.failure()?.errorText}`));
  await build({ root, configFile: path.join(root, "vite.config.ts"), mode: "production", build: { outDir }, logLevel: "silent" });
  for (const entry of [source, path.join(outDir, "index.html")]) {
    await page.goto(pathToFileURL(entry).href, { waitUntil: "commit" });
    await expect(page.locator(".hud-banner-title")).toHaveText("DANMAKU KIT", { timeout: 30_000 });
    await expect(page.locator(".stage-root canvas")).toBeVisible();
    await expect(page.locator("#build-help")).toBeHidden();
    expect(new URL(page.url()).protocol).toBe("file:");
    expect(await page.evaluate(() => "__DANMAKU_KIT_DEBUG_STATE__" in window || "__DANMAKU_KIT_DEBUG_REPLAY__" in window)).toBe(false);
    await page.keyboard.press("Enter");
    await expect(page.locator(".hud-affinity")).toHaveText("[C] BLUE");
    await expect(page.locator(".hud-banner")).toBeHidden();
    await page.keyboard.press("KeyC");
    await expect(page.locator(".hud-affinity")).toHaveText("[C] RED");
    expect(errors).toEqual([]);
  }
});
