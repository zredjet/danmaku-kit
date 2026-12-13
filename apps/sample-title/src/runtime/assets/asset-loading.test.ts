import assert from "node:assert/strict";
import test from "node:test";

import { planAssetLoads, resolveAssetLoadResults, resolveLoadedAssets } from "./asset-loading.ts";
import { resolveAssetUrl } from "./asset-manifest.ts";
import type { AssetManifest, AssetManifestEntry } from "./asset-manifest.ts";

function manifest(assets: Readonly<Record<string, AssetManifestEntry>>): AssetManifest {
  return { version: 1, assets };
}

const sprite = (path: string, extra: Partial<AssetManifestEntry> = {}): AssetManifestEntry => ({
  type: "sprite",
  path,
  required: true,
  usage: "gameplay",
  ...extra,
});

const audio = (path: string, fallback?: string): AssetManifestEntry => ({
  type: "audio", path, required: false, usage: "audio", fallback,
});

const sheet = { width: 32, height: 32, columns: 4, frames: 8, fps: 24, loop: false, anchor: { x: 16, y: 16 } };

test("joins base-relative paths to the base URL", () => {
  assert.equal(resolveAssetUrl("/", "assets/sprites/player.svg"), "/assets/sprites/player.svg");
  assert.equal(resolveAssetUrl("/danmaku-kit/", "assets/a.svg"), "/danmaku-kit/assets/a.svg");
  assert.equal(resolveAssetUrl("./", "assets/a.png"), "./assets/a.png");
  assert.equal(resolveAssetUrl("/danmaku-kit", "assets/a.png"), "/danmaku-kit/assets/a.png");
});

test("uses embedded sprites by manifest path and still scales SVGs and resolves other URLs", () => {
  const url = "data:image/svg+xml;base64,PHN2Zy8+";
  const plan = planAssetLoads(manifest({
    "player.default": sprite("assets/player.svg"),
    "enemy.scout": sprite("assets/scout.png"),
  }), "./", 2, new Map([["assets/player.svg", url]]));

  assert.deepEqual(plan.requests, [
    { key: "enemy.scout", url: "./assets/scout.png", format: "image", rasterScale: 1 },
    { key: "player.default", url, format: "svg", rasterScale: 2 },
  ]);
});

test("plans sprite and sheet textures separately from WAVs, using embedded data by the original path", () => {
  const png = "data:image/png;base64,AA==";
  const wav = "data:audio/wav;base64,AA==";
  const plan = planAssetLoads(manifest({
    "player.default": sprite("assets/sprites/player.svg"),
    "enemy.scout": sprite("assets/sprites/enemy.PNG"),
    "fx.burst": { type: "effect", sheet, path: "assets/burst.png", required: true, usage: "gameplay" },
    "se.hit": audio("assets/hit.WAV"),
    "se.bomb": audio("assets/bomb.wav"),
    "bgm.stage01": audio("assets/audio/stage01.ogg"),
    "fx.custom": { type: "effect", path: "assets/fx.json", required: false, usage: "decorative" },
    "atlas.effects": { type: "atlas", path: "assets/atlas/effects.json", required: false, usage: "decorative" },
  }), "/base/", 3, new Map([["assets/burst.png", png], ["assets/hit.WAV", wav]]));

  assert.deepEqual(plan.requests, [
    { key: "enemy.scout", url: "/base/assets/sprites/enemy.PNG", format: "image", rasterScale: 1 },
    { key: "fx.burst", url: png, format: "image", rasterScale: 1 },
    { key: "player.default", url: "/base/assets/sprites/player.svg", format: "svg", rasterScale: 3 },
  ]);
  assert.deepEqual(plan.audioRequests, [
    { key: "se.bomb", url: "/base/assets/bomb.wav" },
    { key: "se.hit", url: wav },
  ]);
  assert.deepEqual([...plan.notLoaded], [
    ["atlas.effects", "asset type atlas is not supported yet"],
    ["bgm.stage01", "only WAV audio is supported"],
    ["fx.custom", "effect requires a PNG sheet"],
  ]);
});

test("a required WAV must decode and unsupported required formats block startup", () => {
  const assets = manifest({
    "se.launch": { ...audio("launch.wav"), required: true },
    "se.old": { ...audio("old.ogg"), required: true },
  });
  const failures = new Map(planAssetLoads(assets, "./").notLoaded);
  failures.set("se.launch", "WAV decode failed");
  assert.deepEqual(resolveAssetLoadResults(assets, failures), {
    ok: false,
    events: [
      { type: "assetLoadFailed", assetKey: "se.launch", reason: "WAV decode failed" },
      { type: "assetLoadFailed", assetKey: "se.old", reason: "only WAV audio is supported" },
    ],
  });
});

test("maps fallback WAVs and effect sheets without copying buffers, skipping missing audio and built-in silence", () => {
  const effect = { type: "effect", sheet, path: "burst.png", required: true, usage: "decorative" } as const;
  const assets = manifest({
    "se.hit": audio("hit.wav", "se.shot"),
    "se.shot": audio("shot.wav"),
    "se.quiet": audio("quiet.wav", "runtime.audio.silence"),
    "se.skip": audio("skip.wav"),
    "fx.burst": effect,
    "fx.hit": { ...effect, path: "hit.png", required: false, fallback: "fx.burst" },
  });
  const outcome = resolveAssetLoadResults(assets, new Map([
    ["se.hit", "404"], ["se.skip", "decode"], ["se.quiet", "timeout"], ["fx.hit", "size mismatch"],
  ]));
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.events, [
    { type: "assetLoadFailed", assetKey: "fx.hit", reason: "size mismatch" },
    { type: "assetFallbackUsed", assetKey: "fx.hit", fallbackKey: "fx.burst" },
    { type: "assetLoadFailed", assetKey: "se.hit", reason: "404" },
    { type: "assetFallbackUsed", assetKey: "se.hit", fallbackKey: "se.shot" },
    { type: "assetLoadFailed", assetKey: "se.quiet", reason: "timeout" },
    { type: "assetFallbackUsed", assetKey: "se.quiet", fallbackKey: "runtime.audio.silence" },
    { type: "assetLoadFailed", assetKey: "se.skip", reason: "decode" },
    { type: "assetLoadSkipped", assetKey: "se.skip", reason: "decode" },
  ]);
  const buffer = {};
  const sounds = resolveLoadedAssets(outcome.loadedKeys, new Map([["se.shot", buffer]]));
  assert.deepEqual([...sounds.keys()], ["se.hit", "se.shot"]);
  assert.equal(sounds.get("se.hit"), buffer);
  assert.equal(sounds.get("se.shot"), buffer);
  const image = {};
  const images = resolveLoadedAssets(outcome.loadedKeys, new Map([["fx.burst", image]]));
  assert.equal(images.get("fx.hit"), image);
});

test("stops the stage when a required or undroppable gameplay asset fails", () => {
  const required = resolveAssetLoadResults(manifest({ "player.default": sprite("player.svg") }), new Map([["player.default", "404"]]));
  const optionalGameplay = resolveAssetLoadResults(
    manifest({ "enemy.scout": sprite("enemy.svg", { required: false }) }),
    new Map([["enemy.scout", "decode error"]]),
  );

  assert.deepEqual(required, { ok: false, events: [{ type: "assetLoadFailed", assetKey: "player.default", reason: "404" }] });
  assert.deepEqual(optionalGameplay, { ok: false, events: [{ type: "assetLoadFailed", assetKey: "enemy.scout", reason: "decode error" }] });
});

test("follows fallback chains to a loaded asset and skips optional decorative sprites", () => {
  const outcome = resolveAssetLoadResults(manifest({
    "sprite.placeholder": sprite("placeholder.svg"),
    "enemy.alt": sprite("alt.svg", { required: false, fallback: "sprite.placeholder" }),
    "enemy.boss": sprite("boss.svg", { required: false, fallback: "enemy.alt" }),
    "sparkle.bg": sprite("sparkle.svg", { required: false, usage: "decorative" }),
    "burst.hit": { type: "effect", path: "burst.json", required: false, usage: "decorative" },
  }), new Map([
    ["enemy.alt", "404"],
    ["enemy.boss", "404"],
    ["sparkle.bg", "timeout"],
    ["burst.hit", "asset type effect is not supported yet"],
  ]));

  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.ok && [...outcome.loadedKeys], [
    ["enemy.alt", "sprite.placeholder"],
    ["enemy.boss", "sprite.placeholder"],
    ["sprite.placeholder", "sprite.placeholder"],
  ]);
  assert.deepEqual(outcome.events, [
    { type: "assetLoadFailed", assetKey: "burst.hit", reason: "asset type effect is not supported yet" },
    { type: "assetLoadSkipped", assetKey: "burst.hit", reason: "asset type effect is not supported yet" },
    { type: "assetLoadFailed", assetKey: "enemy.alt", reason: "404" },
    { type: "assetFallbackUsed", assetKey: "enemy.alt", fallbackKey: "sprite.placeholder" },
    { type: "assetLoadFailed", assetKey: "enemy.boss", reason: "404" },
    { type: "assetFallbackUsed", assetKey: "enemy.boss", fallbackKey: "sprite.placeholder" },
    { type: "assetLoadFailed", assetKey: "sparkle.bg", reason: "timeout" },
    { type: "assetLoadSkipped", assetKey: "sparkle.bg", reason: "timeout" },
  ]);
});
