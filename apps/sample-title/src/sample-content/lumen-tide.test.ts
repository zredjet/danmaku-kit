import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createDanmakuCore, type CoreResult } from "@danmaku-kit/core";
import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";

import { recordPlayback } from "../runtime/lifecycle/replay.ts";
import { selectStartStage } from "../runtime/lifecycle/stage-difficulty.ts";
import { FIXED_TICKS_PER_SECOND } from "../runtime/loop/fixed-tick-clock.ts";
import { StageLoop } from "../runtime/loop/stage-loop.ts";
import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from "../runtime/view/playfield.ts";
import { expandInputScript, runHeadlessReplay, weavingShotScript } from "../test-support/headless-replay.ts";
import { createSampleTitleCore, loadSampleTitleGame } from "../test-support/sample-title-game.ts";

function value<T>(result: CoreResult<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.errors));
  return result.value;
}

const title = new URL("../../../lumen-tide/", import.meta.url);
const start = { stageId: "stage.moonpool", difficulty: "normal", seed: "lumen-tide" } as const;

async function definition() {
  const result = await loadValidatedGameDefinition({
    gameDefinitionPath: fileURLToPath(new URL("config/game-definition.yaml", title)),
    contentRoot: fileURLToPath(new URL("content/", title)),
  });
  assert.ok(result.ok, JSON.stringify(result.runResult.output));
  assert.deepEqual(result.runResult.output.diagnostics, []);
  return result.definition;
}

test("shares the Core clock and playfield and plays Lumen Tide without registering features", async () => {
  const core = createDanmakuCore();
  assert.equal(core.simulation.ticksPerSecond, FIXED_TICKS_PER_SECOND);
  assert.deepEqual(core.simulation.playfield, { width: PLAYFIELD_WIDTH, height: PLAYFIELD_HEIGHT });
  const pack = await definition();
  assert.equal(pack.content.version, "lumen-tide@content.1");
  assert.deepEqual(pack.enabledFeatures, []);
  assert.equal(pack.defaultPlayerId, "player.skiff");
  assert.deepEqual(selectStartStage(pack, "hard"), { stageId: start.stageId, difficulty: "normal" });
  const game = value(core.load(pack));
  for (const { script, tick, score, kills, lives } of [
    { script: [{ fromTick: 0 }], tick: 1047, score: 0, kills: 0, lives: 0 },
    { script: [{ fromTick: 0, held: ["shot"] as const }], tick: 1135, score: 2220, kills: 11, lives: 2 },
    { script: weavingShotScript(40, 1800), tick: 1387, score: 2580, kills: 13, lives: 2 },
  ]) {
    const { frames, session } = runHeadlessReplay(game, start, expandInputScript(script, 1800));
    const last = frames.at(-1)!;
    assert.equal(last.tick, tick);
    assert.equal(last.state.status, lives === 0 ? "gameOver" : "stageCleared");
    assert.equal(last.state.score, score);
    assert.equal(last.state.player.lives, lives);
    assert.ok(frames.every((frame) => frame.state.features === undefined));
    const events = frames.flatMap((frame) => frame.events);
    assert.equal(events.filter((e) => e.type === "entityDestroyed" && e.reason === "defeated").length, kills);
    const saved = value(session.serialize());
    assert.deepEqual(value(value(game.restore(saved)).serialize()), saved);
  }
});

test("replays the shared host's recording on basic Core and rejects it in the other title", async () => {
  const pack = await definition();
  const host = value(createSampleTitleCore().load(pack));
  const inputs = expandInputScript([{ fromTick: 0, held: ["shot"] }], 1200);
  const loop = new StageLoop(value(host.startStage(start)), {
    sampleTicks: (tick, count) => inputs.slice(tick, tick + count),
    reset() {},
  }, { recordInputs: true });
  for (let tick = 0; tick < inputs.length && !loop.ended; tick++) {
    assert.ok(loop.stepTick().ok);
  }
  const saved = value(loop.serialize());
  const record = recordPlayback(start.seed, loop);
  assert.ok(record);
  const basic = value(createDanmakuCore().load(pack));
  const replay = value(basic.createReplayPlayback(record));
  for (const input of record.inputs) {
    const frame = value(replay.tick());
    assert.equal(frame.replayFinished, input.tick === record.inputs.length - 1);
  }
  assert.deepEqual(value(replay.serialize()), { ...saved, replayCursor: record.inputs.length });
  const other = await loadSampleTitleGame();
  assert.equal(other.restore(saved).ok, false);
  assert.equal(other.createReplayPlayback(record).ok, false);
});
