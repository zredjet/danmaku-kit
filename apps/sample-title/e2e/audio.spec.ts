import { cp, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { expect, test, type Page } from "@playwright/test";
import { build, createServer, type InlineConfig } from "vite";

import type { AssetManifestEntry } from "../src/runtime/assets/asset-manifest.ts";
import { sampleTitleContentPlugin } from "../vite/content-plugin.ts";
import { fileLaunchPlugin, sampleTitleEntryPlugin } from "../vite/html-entry.ts";
import { readDump, waitForLifecycle } from "./support.ts";

const orbitfall = fileURLToPath(new URL("../../orbitfall/", import.meta.url));
const sample = fileURLToPath(new URL("../", import.meta.url));

/** 実タイトルの素材とコードを使い、失敗条件の manifest だけをテスト用 content に書く。 */
async function withAssets(
  root: string,
  edit: (assets: Record<string, AssetManifestEntry>) => void,
): Promise<InlineConfig> {
  const gameDefinitionPath = path.join(root, "config/game-definition.yaml");
  const source = path.join(root, "content");
  const content = await loadValidatedGameDefinition({ gameDefinitionPath, contentRoot: source });
  if (!content.ok) throw new Error(JSON.stringify(content.runResult.output));
  const assets = { ...content.assetManifest.assets };
  edit(assets);
  const contentRoot = test.info().outputPath("content");
  await cp(source, contentRoot, { recursive: true });
  await writeFile(path.join(contentRoot, "assets/manifest.yaml"), JSON.stringify({ version: 1, assets }));
  return {
    root, configFile: false, logLevel: "silent", cacheDir: test.info().outputPath(".vite"),
    plugins: [
      sampleTitleEntryPlugin("Audio test"),
      fileLaunchPlugin(),
      sampleTitleContentPlugin({ gameDefinitionPath, contentRoot }),
    ],
  };
}

async function serve(config: InlineConfig, run: (url: string) => Promise<void>): Promise<void> {
  const server = await createServer({
    logLevel: "silent", cacheDir: test.info().outputPath(".vite"), ...config,
    server: { host: "127.0.0.1", port: 4195 + test.info().parallelIndex, strictPort: false },
  });
  try {
    await server.listen();
    await run(server.resolvedUrls!.local[0]!);
  } finally {
    await server.close();
  }
}

declare global {
  interface Window {
    played: number[];
    stopped: number;
    sourceFrames: number[][];
  }
}

async function monitorPlayback(page: Page) {
  await page.addInitScript(() => {
    window.played = [];
    window.stopped = 0;
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer) window.played.push(this.buffer.duration);
      start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      window.stopped++;
      stop.apply(this, args);
    };
  });
}

test("ORBITFALL keeps playing after a resume denial, retries and drops old sounds", async ({ page }) => {
  const warnings: string[] = [];
  page.on("console", (event) => warnings.push(event.text()));
  await monitorPlayback(page);
  await page.addInitScript(() => {
    // 出力の許可だけを制御する。WAV の取得・復号・再生はブラウザを通す。
    let attempts = 0;
    window.AudioContext = class extends AudioContext {
      override get state(): AudioContextState { return attempts < 2 ? "suspended" : super.state; }
      override resume() {
        if (++attempts === 1) {
          return Promise.reject(new DOMException("test denial", "NotAllowedError"));
        }
        return super.resume();
      }
      // 手動でまとめて進めた tick は同じ時刻とし、連射の抑制を負荷に依存させない。
      override get currentTime() { return 0; }
    };
  });
  await serve({ configFile: path.join(orbitfall, "vite.config.ts") }, async (url) => {
    await page.goto(url);
    await expect(page.locator('[data-action="campaign"]')).toBeVisible();
    const step = (ticks = 0) => page.evaluate((count) => {
      window.__ORBITFALL__.advance(Array(count).fill(undefined));
      return window.__ORBITFALL__.read();
    }, ticks);
    expect(await step()).toMatchObject({ sound: true, audioStatus: "suspended" });
    await page.keyboard.press("Enter");
    expect(await step(1)).toMatchObject({ screen: "playing", tick: 1, sound: true, audioStatus: "error" });
    expect(warnings.join("\n")).toContain("audio playback failed");
    expect(warnings.join("\n")).not.toContain("failed to load");
    await page.keyboard.down("KeyZ");
    await expect.poll(() => step()).toMatchObject({ audioStatus: "running" });
    expect(await page.evaluate(() => window.played)).toEqual([]);
    await step(15);
    await page.keyboard.up("KeyZ");
    expect(await page.evaluate(() => window.played)).toHaveLength(1);
    await page.keyboard.press("KeyX");
    await step(1);
    await page.keyboard.press("KeyP");
    expect(await step()).toMatchObject({ screen: "paused", audioStatus: "suspended" });
    expect(await page.evaluate(() => window.stopped)).toBeGreaterThan(0);
    const paused = await page.evaluate(() => window.played);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("KeyP");
    expect(await step()).toMatchObject({ screen: "playing", audioStatus: "running" });
    expect(await page.evaluate(() => window.played)).toEqual(paused);
    await page.keyboard.press("KeyM");
    expect(await step()).toMatchObject({ audioStatus: "muted" });
    await page.keyboard.down("KeyZ");
    await step(15);
    expect(await page.evaluate(() => window.played)).toEqual(paused);
  });
});

test("ORBITFALL remains playable without a decoder when all WAVs are optional", async ({ page }) => {
  const log: string[] = [];
  page.on("console", (event) => log.push(event.text()));
  await page.addInitScript(() => { Object.defineProperty(window, "OfflineAudioContext", { value: undefined }); });
  await serve({ configFile: path.join(orbitfall, "vite.config.ts") }, async (url) => {
    await page.goto(url);
    await expect(page.locator("#audio")).toBeDisabled();
    expect(log.join("\n")).toContain("se.launch skipped: WAV decoder unavailable");
    await page.keyboard.press("Enter");
    await page.keyboard.press("KeyM");
    await expect.poll(() => page.evaluate(() => window.__ORBITFALL__.read()))
      .toMatchObject({ screen: "playing", sound: false, audioStatus: "muted" });
  });
});

test("ORBITFALL uses fallback WAV and sheet dimensions offline, skipping optional assets", async ({ page }, info) => {
  const config = await withAssets(orbitfall, (assets) => {
    assets["se.launch"] = { ...assets["se.launch"]!, path: "assets/missing.wav", fallback: "se.shot" };
    assets["se.hit"] = { ...assets["se.hit"]!, path: "assets/no-hit.wav" };
    assets["art.title"] = { ...assets["art.title"]!, path: "assets/no-title.png", required: false };
    assets["fx.jet"] = { ...assets["fx.jet"]!, path: assets["fx.hit"]!.path, required: false, fallback: "fx.burst" };
  });
  const outDir = info.outputPath("dist");
  await build({ ...config, mode: "production", build: { outDir, copyPublicDir: false } });
  const messages: string[] = [];
  page.on("console", (event) => messages.push(event.text()));
  await monitorPlayback(page);
  await page.addInitScript(() => {
    window.sourceFrames = [];
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof draw>) {
      if (args.length === 9) window.sourceFrames.push([args[3], args[4]]);
      draw.apply(this, args);
    } as typeof draw;
  });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(outDir, "index.html")).href);
  await expect(page.locator('[data-action="campaign"]')).toBeVisible();
  const log = messages.join("\n");
  expect(log).toContain("se.launch uses fallback se.shot");
  expect(log).toContain("se.hit skipped");
  expect(log).toContain("art.title skipped");
  expect(log).toContain("fx.jet uses fallback fx.burst");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.played[0])).toBeCloseTo(0.064, 4);
  await expect.poll(() => page.evaluate(() => window.sourceFrames)).toContainEqual([96, 96]);
});

test("ORBITFALL reports required audio decode and image failures together and blocks play", async ({ page }) => {
  const config = await withAssets(orbitfall, (assets) => {
    assets["se.launch"] = { ...assets["se.launch"]!, required: true };
  });
  await page.route("**/assets/audio/launch.wav", (route) => route.fulfill({ body: "invalid WAV" }));
  await page.route("**/assets/art/title.png", (route) => route.fulfill({ status: 404 }));
  await serve(config, async (url) => {
    await page.goto(url);
    await expect(page.locator("#boot")).toContainText("se.launch");
    await expect(page.locator("#boot")).toContainText("WAV decode failed");
    await expect(page.locator("#boot")).toContainText("art.title");
    await page.keyboard.press("Enter");
    await expect(page.locator("#app")).toBeHidden();
  });
});

test("Phaser blocks on a broken required WAV, then plays a fallback after the WAV is repaired", async ({ page }) => {
  const config = await withAssets(sample, (assets) => {
    assets["se.alternate"] = { type: "audio", usage: "audio", required: true, path: "assets/alternate.wav" };
    assets["se.shot"] = { type: "audio", usage: "audio", required: false, path: "assets/shot.wav", fallback: "se.alternate" };
  });
  let broken = true;
  await page.route("**/assets/alternate.wav", (route) => route.fulfill(
    broken ? { body: "invalid WAV" } : { path: path.join(orbitfall, "public/assets/audio/shot.wav") },
  ));
  await page.route("**/assets/shot.wav", (route) => route.fulfill({ status: 404 }));
  await monitorPlayback(page);
  const log: string[] = [];
  page.on("console", (event) => log.push(event.text()));
  await serve(config, async (url) => {
    await page.goto(url);
    await expect(page.locator(".hud-error")).toContainText("se.alternate failed to load: WAV decode failed");
    expect((await readDump(page)).assetStatus).toBe("error");
    broken = false;
    await page.reload();
    await waitForLifecycle(page, "title");
    expect(await readDump(page)).toMatchObject({ assetStatus: "ready", audioStatus: "suspended" });
    expect(log.join("\n")).toContain("se.shot uses fallback se.alternate");
    await page.keyboard.press("Enter");
    await waitForLifecycle(page, "playing");
    await page.keyboard.down("KeyZ");
    await expect.poll(() => page.evaluate(() => window.played[0])).toBeCloseTo(0.064, 4);
    expect((await readDump(page)).audioStatus).toBe("running");
  });
});
