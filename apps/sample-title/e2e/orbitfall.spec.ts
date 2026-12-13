import path from "node:path";
import { copyFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDanmakuCore, type GameFrame, type InputFrame } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { expect, test, type Page } from "@playwright/test";
import { build, createServer } from "vite";
import { sectors, unwrap } from "../../orbitfall/src/runtime/flight.ts";
import { createOrbitfallPilot } from "../../../tests/fixtures/orbitfall-inputs.ts";

const root = fileURLToPath(new URL("../../orbitfall/", import.meta.url));
const configFile = path.join(root, "vite.config.ts");

type Debug = {
  advance(commands: (InputFrame | undefined)[] | null): void;
  read(): {
    screen: string; sound: boolean; tick: number; stage: string; frame: GameFrame;
    score: number; hp: number; replay: boolean; effects: { key: string }[];
  };
};
declare global {
  interface Window {
    __ORBITFALL__: Debug;
    audioStarts: number;
  }
}

async function step(page: Page, inputs: InputFrame[] | number) {
  return page.evaluate((commands) => {
    window.__ORBITFALL__.advance(typeof commands === "number" ? Array(commands).fill(undefined) : commands);
    return window.__ORBITFALL__.read();
  }, inputs);
}

test("ORBITFALL campaign clears all bosses through the menu, with replay and independent practice", async ({ page }, info) => {
  const server = await createServer({
    configFile, logLevel: "silent", cacheDir: info.outputPath(".vite"),
    server: { host: "127.0.0.1", port: 4193, strictPort: false },
  });
  const pack = await loadValidatedGameDefinition({
    gameDefinitionPath: path.join(root, "config/game-definition.yaml"), contentRoot: path.join(root, "content"),
  });
  if (!pack.ok) throw new Error(JSON.stringify(pack.runResult.output));
  const game = unwrap(createDanmakuCore({ features: [bombFeature, grazeFeature, bossFeature] }).load(pack.definition));
  try {
    await server.listen();
    await page.goto(server.resolvedUrls!.local[0]!);
    await expect(page.locator('[data-action="campaign"]')).toBeVisible();
    await expect.poll(async () => (await step(page, 0)).sound).toBe(true);
    let score = 0;
    for (const sector of sectors) {
      await page.keyboard.press("Enter");
      const session = unwrap(game.startStage({ stageId: sector.id, difficulty: "normal", seed: "orbitfall/" + sector.id }));
      const pilot = createOrbitfallPilot(pack.definition);
      const commands: InputFrame[] = [];
      let frame: GameFrame | undefined;
      let boss = -1;
      for (let tick = 0; tick < 3600; tick++) {
        const input = pilot(tick, frame);
        commands.push(input);
        frame = unwrap(session.tick(input));
        if (frame.events.some((e) => e.type === "bossAppeared")) boss = tick;
        if (frame.state.status !== "playing") break;
      }
      expect(boss).toBeGreaterThan(0);
      expect(frame?.state.status).toBe("stageCleared");
      const mid = await step(page, commands.slice(0, boss + 160));
      expect(mid.stage).toBe(sector.id);
      expect(mid.hp).toBeGreaterThan(0);
      await expect(page.locator("#boss")).toBeVisible();
      const encounter = pack.definition.content.stages.find((stage) => stage.id === sector.id)!.boss!;
      await expect(page.locator("#boss b")).toHaveText(encounter.enemy.slice(6).toUpperCase());
      const end = await step(page, commands.slice(boss + 160));
      expect(end.effects.some((item) => item.key === "boss")).toBe(true);
      score += frame!.state.score;
      expect(await step(page, 56)).toMatchObject({ screen: "result", score });
    }
    await expect(page.locator("#heading")).toContainText("ALL CLEAR");
    await page.keyboard.press("KeyV");
    expect(await step(page, 20)).toMatchObject({ screen: "playing", replay: true });
    await page.keyboard.press("Escape");
    await page.locator('[data-action="result"]').click();
    expect(await step(page, 0)).toMatchObject({ screen: "result", score });
    await page.keyboard.press("Escape");
    for (const [index, sector] of sectors.entries()) {
      await page.locator('[data-action="practice"]').click();
      await page.locator(`[data-action="${index}"]`).click();
      await page.keyboard.down("KeyZ");
      await page.keyboard.press("KeyX");
      const start = await step(page, 1);
      await page.keyboard.up("KeyZ");
      expect(start).toMatchObject({ stage: sector.id, score: 0, frame: { state: { features: { bombCount: 1 } } } });
      expect(start.effects.map((item) => item.key)).toContain("bomb");
      expect(start.frame.state.entities.some((e) => e.kind === "playerShot")).toBe(true);
      expect((await step(page, 1000)).screen).toBe("result");
      await expect(page.locator('[data-action="next"]')).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  } finally {
    await server.close();
  }
});

test("ORBITFALL production works offline, including WAV playback, mute, pause and restart", async ({ page }, info) => {
  const outDir = info.outputPath("dist");
  await build({ configFile, mode: "production", build: { outDir }, logLevel: "silent" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => errors.push(request.url().slice(0, 100)));
  await page.addInitScript(() => {
    window.audioStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer && this.buffer.length > 0) window.audioStarts++;
      start.apply(this, args);
    };
  });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(outDir, "index.html")).href);
  await expect(page.locator("#choices")).toBeVisible();
  expect(await page.evaluate(() => "__ORBITFALL__" in window)).toBe(false);
  await page.keyboard.press("Enter");
  await page.keyboard.down("KeyZ");
  await expect.poll(() => page.evaluate(() => window.audioStarts)).toBeGreaterThan(1);
  await page.keyboard.press("KeyM");
  const starts = await page.evaluate(() => window.audioStarts);
  await page.keyboard.press("KeyX");
  await expect(page.locator("#bombs")).toHaveAttribute("data-count", "1");
  await page.keyboard.up("KeyZ");
  expect(await page.evaluate(() => window.audioStarts)).toBe(starts);
  await page.keyboard.press("KeyP");
  await expect(page.locator("#heading")).toContainText("PAUSED");
  await page.locator('[data-action="retry"]').click();
  await expect(page.locator("#bombs")).toHaveAttribute("data-count", "2");
  const launcher = info.outputPath("index.html");
  await copyFile(path.join(root, "index.html"), launcher);
  await page.goto(pathToFileURL(launcher).href);
  await expect(page.locator('[data-action="campaign"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe("ORBITFALL touch controls", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("drags to steer and fire, releases the trigger and taps a bomb", async ({ page }, info) => {
    const server = await createServer({
      configFile, logLevel: "silent", cacheDir: info.outputPath(".vite"),
      server: { host: "127.0.0.1", port: 4194, strictPort: false },
    });
    try {
      await server.listen();
      await page.goto(server.resolvedUrls!.local[0]!);
      await page.locator('[data-action="campaign"]').tap();
      await step(page, 0);
      const bounds = (await page.locator("canvas").boundingBox())!;
      const pos = (frame: GameFrame) => frame.state.entities.find((e) => e.kind === "player")!.position.x;
      const first = await step(page, 1);
      await page.mouse.move(bounds.x + 110, bounds.y + 140);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 162, bounds.y + 140);
      const drag = await step(page, 10);
      expect(pos(drag.frame)).toBeGreaterThan(pos(first.frame));
      expect(drag.frame.state.entities.some((e) => e.kind === "playerShot")).toBe(true);
      await page.mouse.up();
      await page.locator("#touch-bomb").tap();
      expect((await step(page, 1)).frame.state.features?.bombCount).toBe(1);
      const after = await step(page, 60);
      expect(after.frame.state.entities.some((e) => e.kind === "playerShot")).toBe(false);
      await page.locator("#pause").tap();
      await expect(page.locator("#heading")).toContainText("PAUSED");
    } finally {
      await server.close();
    }
  });
});
