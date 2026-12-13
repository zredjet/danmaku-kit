import assert from "node:assert/strict";
import test from "node:test";

import type { GameFrame, StageSession } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { createMoveInputFrame } from "../../basic/test-support/input-frames.ts";
import { enableInternalTestHooksForTestFile } from "../../basic/test-support/internal-test-hooks.ts";
import { assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { captureHeadlessDebugStateForTest } from "../../basic/testing/debug-state.ts";
import { createDanmakuCoreWithTestingHooksForTest } from "../../basic/testing/testing-hooks.ts";
import { createGrazeStageDefinition, loadGrazeStage } from "./test-support/graze-stage.ts";

enableInternalTestHooksForTestFile();

function advance(session: StageSession, tick: number, x: -1 | 0 | 1 = 0): GameFrame {
  return assertTickOk(session.tick(createMoveInputFrame(tick, x, 0, [])), `tick ${tick}`);
}

function grazes(frame: GameFrame) {
  return frame.events.filter((event) => event.type === "playerGrazed");
}

test("batches grazes in bullet id order before a hit and excludes both colliding and distant bullets", () => {
  // id 7 は hit の境界、8 はその外、9 は graze の外縁、10 はその外。11 も hit の内側にある。
  const session = startStageFromLoadedGame(loadGrazeStage([7, 7.5, -16, 16.5, 0]));
  const frame = advance(session, 0);
  assert.deepEqual(grazes(frame), [{ type: "playerGrazed", tick: 0, bulletIds: [8, 9], total: 2 }]);
  assert.equal(Object.isFrozen(grazes(frame)[0]!.bulletIds), true);
  const hit = frame.events.find((event) => event.type === "playerHit");
  assert.equal(hit?.sourceEntityId, 7);
  assert.equal(frame.events.indexOf(grazes(frame)[0]!) + 1, frame.events.indexOf(hit!));
  assert.equal(frame.state.features?.grazeCount, 2);
  assert.equal(frame.state.player.lives, 2);
  assert.equal(frame.state.score, 0);
  assert.equal(frame.events.some((event) => event.type === "scoreChanged"), false);
  assert.deepEqual(frame.state.entities.filter((entity) => entity.kind === "enemyBullet").map(({ id }) => id), [8, 9, 10, 11]);
});

test("checks the moved positions of both the player and the bullet, including a later hit by the same bullet", () => {
  const session = startStageFromLoadedGame(loadGrazeStage([24], { speedX: -4 }));
  // 初めの tick に自機が右へ 4、弾が左へ 4 動く。距離は 16、12、8、4 と縮む。
  const frames = [advance(session, 0, 1), advance(session, 1), advance(session, 2), advance(session, 3)];
  assert.deepEqual(frames.flatMap(grazes), [{ type: "playerGrazed", tick: 0, bulletIds: [3], total: 1 }]);
  assert.deepEqual(frames.map((frame) => frame.state.player.lives), [3, 3, 3, 2]);
  assert.deepEqual(frames.map((frame) => frame.state.features?.grazeCount), [1, 1, 1, 1]);
});

test("queries the graze radius across grid cells and uses the circle inside that region", () => {
  // 外縁は 96。横に 96、縦に 8 離れた弾は矩形には入るが円の外にある。
  const session = startStageFromLoadedGame(loadGrazeStage([96, -95], { radius: 92, speedY: 8 }));
  const frame = advance(session, 0);
  assert.deepEqual(grazes(frame), [{ type: "playerGrazed", tick: 0, bulletIds: [5], total: 1 }]);
  assert.equal(frame.state.player.lives, 3);
});

test("counts each tick with oncePerBullet off, except during post-hit invincibility", () => {
  const session = startStageFromLoadedGame(loadGrazeStage([0, 16, -16], { oncePerBullet: false }));
  const frames = Array.from({ length: 5 }, (_, tick) => advance(session, tick));
  assert.deepEqual(frames.map((frame) => frame.state.player.invincibleTicksRemaining), [2, 1, 0, 0, 0]);
  assert.deepEqual(frames.map((frame) => frame.state.features?.grazeCount), [2, 2, 2, 4, 6]);
  assert.deepEqual(frames.flatMap(grazes), [
    { type: "playerGrazed", tick: 0, bulletIds: [6, 7], total: 2 },
    { type: "playerGrazed", tick: 3, bulletIds: [6, 7], total: 4 },
    { type: "playerGrazed", tick: 4, bulletIds: [6, 7], total: 6 },
  ]);
});

test("includes graze state in the hash golden and counts one event for a batch", () => {
  const core = createDanmakuCoreWithTestingHooksForTest("0.0.0", {}, [grazeFeature]);
  const loaded = core.load(createGrazeStageDefinition([12, -12]));
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  advance(session, 0);
  const capture = captureHeadlessDebugStateForTest(session);
  assert.ok(capture.ok);
  assert.deepEqual(capture.value.state.enabledFeatureStates, [{
    feature: "graze",
    stateVersion: 1,
    payload: { count: 2, bulletIds: [4, 5] },
  }]);
  assert.equal(capture.value.dump.eventCounts?.playerGrazed, 1);
  assert.equal(capture.value.dump.stateHash, "88eb11993d60b9fe");
});
