import assert from "node:assert/strict";
import test from "node:test";

import type { AssetManifest, EffectSheet } from "./asset-manifest.ts";
import { effectFrameAt, effectSheetTicks, matchesSheetSize, resolveEffectSheets } from "./effect-sheet.ts";

const boss: EffectSheet = { width: 224, height: 224, columns: 5, frames: 20, fps: 24, loop: false, anchor: { x: 112, y: 112 } };

test("uses the 60 Hz display clock without rounding the duration of each 24 fps frame", () => {
  assert.equal(effectSheetTicks(boss), 50);
  assert.equal(effectFrameAt(boss, -1), null);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 47, 48, 49, 50].map((tick) => effectFrameAt(boss, tick)),
    [0, 0, 0, 1, 1, 2, 18, 19, 19, null]);
});

test("supports a partially filled row and loops without sampling the empty cells", () => {
  const sheet = { ...boss, frames: 17, loop: true };
  assert.ok(matchesSheetSize(sheet, 1120, 896));
  assert.ok(!matchesSheetSize(sheet, 1119, 896));
  assert.ok(!matchesSheetSize(sheet, 1120, 672));
  assert.equal(effectSheetTicks(sheet), 43);
  assert.equal(effectFrameAt(sheet, 42), 16);
  assert.equal(effectFrameAt(sheet, 43), 0);
  assert.equal(effectFrameAt(sheet, 85), 0);
});

test("looks up the resolved asset's sheet including its anchor and drops unavailable sheets", () => {
  const entry = { type: "effect", path: "large.png", usage: "decorative", required: false, sheet: boss } as const;
  const small = { ...boss, width: 32, height: 48, columns: 4, frames: 8, fps: 30, anchor: { x: 16, y: 8 } };
  const manifest: AssetManifest = {
    version: 1,
    assets: {
      large: { ...entry, fallback: "small" },
      small: { ...entry, path: "small.png", sheet: small },
      omitted: entry,
      still: { type: "sprite", path: "still.svg", usage: "gameplay", required: true },
    },
  };
  const loaded = new Map([["large", "small"], ["small", "small"], ["still", "still"]]);
  assert.deepEqual(resolveEffectSheets(manifest, loaded), new Map([["large", small], ["small", small]]));
  assert.equal(resolveEffectSheets(manifest).get("large"), boss);
});
