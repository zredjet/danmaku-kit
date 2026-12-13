import { cp, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { expect, test, type Page } from "@playwright/test";
import { createServer } from "vite";

import { sampleTitleContentPlugin } from "../vite/content-plugin.ts";
import { sampleTitleEntryPlugin } from "../vite/html-entry.ts";
import { readDump, waitForLifecycle, waitForTicks } from "./support.ts";

const app = fileURLToPath(new URL("../", import.meta.url));
const orbitfall = fileURLToPath(new URL("../../orbitfall/", import.meta.url));

async function assets(root: string) {
  const content = await loadValidatedGameDefinition({
    gameDefinitionPath: path.join(root, "config/game-definition.yaml"),
    contentRoot: path.join(root, "content"),
  });
  if (!content.ok) throw new Error(JSON.stringify(content.runResult.output));
  return content.assetManifest.assets;
}

type Draw = { tick: number; sx: number; sy: number; width: number; height: number; x: number; y: number };

declare global {
  interface Window {
    sheetDraws: Draw[];
  }
}

/** このページだけ Phaser の AUTO に Canvas 2D を選ばせ、シートの切り出しと変換後の左上座標を記録する。 */
async function traceSheets(page: Page) {
  await page.addInitScript(() => {
    window.sheetDraws = [];
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(method, canvas, args) {
        return String(args[0]).includes("webgl") ? null : Reflect.apply(method, canvas, args);
      },
    });
    const ctx = CanvasRenderingContext2D.prototype;
    ctx.drawImage = new Proxy(ctx.drawImage, {
      apply(method, context: CanvasRenderingContext2D, args) {
        const [image, sx, sy, width, height, dx, dy] = args;
        if (args.length === 9 && context.canvas.isConnected && image.width >= 128 && image.height >= 96) {
          const tick = window.__DANMAKU_KIT_DEBUG_STATE__?.().tick;
          if (tick && tick <= 100) {
            const { x, y } = context.getTransform().transformPoint({ x: dx, y: dy });
            window.sheetDraws.push({ tick, sx, sy, width, height, x, y });
          }
        }
        return Reflect.apply(method, context, args);
      },
    });
  });
}

test.use({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });

test("Phaser loops a fallback jet at its anchor and plays shot and defeat sheets once", async ({ page }, info) => {
  const contentRoot = info.outputPath("content");
  const publicDir = info.outputPath("public");
  await cp(path.join(app, "content"), contentRoot, { recursive: true });
  await cp(path.join(app, "public"), publicDir, { recursive: true });
  await cp(path.join(orbitfall, "public/assets/effects"), path.join(publicDir, "assets/effects"), { recursive: true });
  const fx = await assets(orbitfall);
  await writeFile(path.join(contentRoot, "assets/manifest.yaml"), JSON.stringify({ version: 1, assets: {
    ...await assets(app),
    // 画像が 256 × 128、設定が 384 × 288。代替先の 32 × 48 のコマと (16, 8) の基準点を使う。
    "fx.jet": { ...fx["fx.burst"], path: fx["fx.hit"]!.path, required: false, fallback: "fx.engine" },
    "fx.engine": fx["fx.jet"],
    "fx.hit": fx["fx.hit"],
    "fx.burst": fx["fx.burst"],
  } }));
  const server = await createServer({
    root: app, publicDir, configFile: false, logLevel: "silent", cacheDir: info.outputPath(".vite"),
    plugins: [
      sampleTitleEntryPlugin("Effect test"),
      sampleTitleContentPlugin({ gameDefinitionPath: path.join(app, "config/game-definition.yaml"), contentRoot }),
    ],
    server: { host: "127.0.0.1", port: 4215, strictPort: false },
  });
  const messages: string[] = [];
  page.on("console", (event) => messages.push(event.text()));
  try {
    await server.listen();
    await traceSheets(page);
    await page.goto(`${server.resolvedUrls!.local[0]!}?preview=stage:stage.stage_01&jump=120&paused=1&seed=sheet`);
    await waitForLifecycle(page, "paused");
    expect(messages.join("\n")).toContain("fx.jet uses fallback fx.engine");

    // 中央に降りてくる drone に 1 発だけ撃つ。停止中も N で自機の tick を進めると、噴射は 2 tick ごとに進む。
    await page.keyboard.down("z");
    for (let i = 0; i < 42; i++) {
      await page.keyboard.press("n");
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (i === 0) await page.keyboard.up("z");
    }
    const paused = await readDump(page);
    expect(paused.tick).toBe(42);
    expect(paused.entityCounts).toMatchObject({ playerShot: 0, pickup: 2 });
    const draws = await page.evaluate(() => window.sheetDraws);
    for (let tick = 1; tick <= 17; tick++) {
      const index = Math.floor((tick - 1) / 2) % 8;
      expect(draws.find((d) => d.tick === tick && d.width === 32)).toMatchObject({
        sx: index % 4 * 32, sy: Math.floor(index / 4) * 48, height: 48,
        x: paused.playerPosition!.x - 16, y: paused.playerPosition!.y + 10 - 8,
      });
    }
    // 命中と撃破は pause 中は最初のコマのまま。再開すると表示用の時計で各 1 周して消える。
    for (const size of [64, 96]) {
      expect(draws.find((d) => d.tick === 42 && d.width === size)).toMatchObject({ sx: 0, sy: 0, height: size });
    }
    await page.keyboard.press("p");
    await waitForLifecycle(page, "playing");
    await waitForTicks(page, 40);
    const resumed = await page.evaluate(() => window.sheetDraws.filter((d) => d.tick > 42));
    expect(resumed.some((d) => d.tick >= 80 && d.width === 32)).toBe(true);
    for (const size of [64, 96]) {
      const frames = resumed.filter((d) => d.width === size).map((d) => d.sy / size * 4 + d.sx / size);
      expect(frames.some((i) => i >= 4)).toBe(true);
      expect(frames).toEqual([...frames].sort((a, b) => a - b));
      expect(resumed.some((d) => d.tick >= 80 && d.width === size)).toBe(false);
    }
  } finally {
    await server.close();
  }
});
