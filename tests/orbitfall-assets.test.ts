import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { formatValidateContentHuman, loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { matchesSheetSize } from "../apps/sample-title/src/runtime/assets/effect-sheet.ts";

const root = fileURLToPath(new URL("../apps/orbitfall/", import.meta.url));

async function loadAssets() {
  const loaded = await loadValidatedGameDefinition({
    gameDefinitionPath: path.join(root, "config/game-definition.yaml"),
    contentRoot: path.join(root, "content"),
  });
  assert.ok(loaded.ok, formatValidateContentHuman(loaded.runResult.output));
  return loaded.assetManifest.assets;
}

test("ORBITFALL includes the assets declared in its manifest", async () => {
  const assets = await loadAssets();
  for (const key of ["art.title", "art.orbit", "art.reentry", "art.facility"]) {
    assert.equal(assets[key]?.type, "sprite", key);
  }
  for (const [key, asset] of Object.entries(assets)) {
    const file = await stat(path.join(root, "public", asset.path));
    assert.ok(file.isFile() && file.size > 0, key);
  }
});

test("ORBITFALL WAV cues match the sample rate, channel count and duration of their segraph sources", async () => {
  const assets = await loadAssets();
  for (const name of ["select", "launch", "shot", "hit", "burst", "damage", "bomb", "warning", "boss", "clear"]) {
    const asset = assets[`se.${name}`];
    assert.ok(asset?.type === "audio", name);
    const wav = await readFile(path.join(root, "public", asset.path));
    const { audio } = JSON.parse(await readFile(path.join(root, "graphs/audio", name + ".se.json"), "utf8"));
    assert.equal(wav.toString("ascii", 8, 16), "WAVEfmt ", name);
    assert.equal(wav.readUInt16LE(20), 1, name);
    assert.equal(wav.readUInt16LE(22), audio.channels, name);
    assert.equal(wav.readUInt32LE(24), audio.sampleRate, name);
    assert.equal(wav.readUInt16LE(34), 16, name);
    const bytes = Math.round(audio.duration * audio.sampleRate) * audio.channels * 2;
    assert.equal(wav.toString("ascii", 36, 40), "data", name);
    assert.equal(wav.readUInt32LE(40), bytes, name);
    assert.equal(wav.length, bytes + 44, name);
    assert.ok(wav.subarray(44).some((byte) => byte !== 0), name);
  }
});

test("ORBITFALL effect sheets match their PNG dimensions and fxgraph timing", async () => {
  const assets = await loadAssets();
  for (const name of ["hit", "burst", "boss", "bomb", "jet"]) {
    const asset = assets[`fx.${name}`];
    assert.ok(asset?.type === "effect" && asset.sheet, name);
    const { width, height, columns, frames, fps, loop, anchor } = asset.sheet;
    const png = await readFile(path.join(root, "public", asset.path));
    // PNG 署名、IHDR の長さ（13 bytes）とチャンク名。直後に幅、高さが続く。
    assert.equal(png.toString("hex", 0, 16), "89504e470d0a1a0a0000000d49484452", name);
    assert.ok(matchesSheetSize(asset.sheet, png.readUInt32BE(16), png.readUInt32BE(20)), name);
    assert.equal(png[25], 6, `${name} must be RGBA`);

    const graph = JSON.parse(await readFile(path.join(root, "graphs/effects", `${name}.fx.json`), "utf8"));
    assert.deepEqual(graph.canvas.size, [width, height], name);
    assert.equal(graph.canvas.frames, frames, name);
    assert.equal(graph.nodes.out.columns, columns, name);
    assert.equal(graph.canvas.fps, fps, name);
    assert.equal(graph.canvas.loop, loop, name);
    assert.equal(loop, name === "jet", name);
    assert.deepEqual([anchor.x, anchor.y], [graph.canvas.anchor[0] * width, graph.canvas.anchor[1] * height], name);
  }
});
