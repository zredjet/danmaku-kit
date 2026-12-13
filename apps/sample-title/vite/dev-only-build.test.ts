import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build, type Rolldown } from "vite";

const sample = new URL("../", import.meta.url);
const lumen = new URL("../../lumen-tide/", import.meta.url);
/** debug state dump の hook と、Preview（panel の class 名と合成する stage の id）と、その dev-only の cheat（Phase 2B-10）。 */
const DEV_ONLY_MARKERS = [
  "__DANMAKU_KIT_DEBUG_STATE__",
  "__DANMAKU_KIT_DEBUG_REPLAY__",
  "preview-panel",
  "stage.preview",
  "_preview_cheat",
];

/** sample app を `mode` で build し、出力した JavaScript をつなげて返す（file には書かない）。 */
async function buildJavaScript(mode: string, directory = sample): Promise<string> {
  const result = await build({
    configFile: fileURLToPath(new URL("vite.config.ts", directory)),
    mode,
    logLevel: "silent",
    build: { write: false },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  return outputs
    .flatMap((output) => output.output)
    .flatMap((item) => item.type === "chunk" ? [item.code] : [])
    .join("\n");
}

test("puts the browser debug hooks and the preview in test builds but not in production builds", async () => {
  const production = await buildJavaScript("production");
  const testBuild = await buildJavaScript("test");
  const alternate = await buildJavaScript("production", lumen);

  for (const marker of DEV_ONLY_MARKERS) {
    assert.equal(production.includes(marker), false, `production build must not contain ${marker}`);
    assert.equal(alternate.includes(marker), false, `Lumen Tide must not contain ${marker}`);
    assert.equal(testBuild.includes(marker), true, `test build must contain ${marker}`);
  }
  for (const marker of ["KeyV", "V to replay", "replayPlayback"]) {
    assert.ok(production.includes(marker), `production build must include replay control ${marker}`);
    assert.ok(alternate.includes(marker), `Lumen Tide must include replay control ${marker}`);
  }

  // 同じエントリーから build しても、相手の定義や file: 用の画像データを取り込まない。
  for (const [directory, own, other, stage, sprite] of [
    [sample, production, alternate, "stage.stage_01", "player.svg"],
    [lumen, alternate, production, "stage.moonpool", "skiff.svg"],
  ] as const) {
    const image = await readFile(new URL(`public/assets/sprites/${sprite}`, directory), "base64");
    for (const marker of [stage, image]) {
      assert.ok(own.includes(marker), `missing ${stage} content`);
      assert.ok(!other.includes(marker), `cross-title content in bundle: ${stage}`);
    }
  }
});
