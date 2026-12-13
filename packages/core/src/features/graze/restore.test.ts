import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { LoadedGame, SerializedGameState, SerializedJsonValue } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { createMoveInputFrame, createShotInputFrame } from "../../basic/test-support/input-frames.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { createDroppingEnemyDefinition } from "../pickup/test-support/pickup-definitions.ts";
import { createGrazeStageDefinition, loadGrazeStage } from "./test-support/graze-stage.ts";

function serializeAfter(game: LoadedGame, ticks: number): SerializedGameState {
  const session = startStageFromLoadedGame(game);
  for (let tick = 0; tick < ticks; tick += 1) {
    assertTickOk(session.tick(createEmptyInputFrame(tick)), `tick ${tick}`);
  }
  return assertSerializeOk(session.serialize(), `serialize after ${ticks}`);
}

function withGraze(snapshot: SerializedGameState, payload: SerializedJsonValue): SerializedGameState {
  return {
    ...snapshot,
    state: {
      ...snapshot.state,
      enabledFeatureStates: [{ ...snapshot.state.enabledFeatureStates[0]!, payload }],
    },
  };
}

function assertInvalid(game: LoadedGame, snapshot: SerializedGameState, payload: SerializedJsonValue): void {
  const result = game.restore(withGraze(snapshot, payload));
  assert.equal(!result.ok && result.errors[0]!.code, "state.invalidShape", JSON.stringify(payload));
}

test("keeps the grazed ids sorted and does not graze again on re-entry after restore", () => {
  // 初めに右の弾 (4) は外、左の弾 (5) は graze の外縁。右へ 4 px 移動してから元の位置に戻る。
  const game = loadGrazeStage([18, -16]);
  const source = startStageFromLoadedGame(game);
  const moves = [0, 1, -1, 1] as const;
  const grazed = [[5], [4], [], []];
  const retained = [[5], [4, 5], [4, 5], [4, 5]];
  for (const [tick, direction] of moves.entries()) {
    const before = assertSerializeOk(source.serialize(), "before restore");
    const restored = game.restore(before);
    assert.ok(restored.ok, JSON.stringify(restored.ok ? null : restored.errors));
    assert.deepEqual(assertSerializeOk(restored.value.serialize(), "after restore"), before);
    const input = createMoveInputFrame(tick, direction, 0, []);
    const frame = assertTickOk(source.tick(input), `tick ${tick}`);
    assert.deepEqual(assertTickOk(restored.value.tick(input), `restored tick ${tick}`), frame);
    assert.deepEqual(frame.events.flatMap((event) => event.type === "playerGrazed" ? event.bulletIds : []), grazed[tick]);
    const after = assertSerializeOk(source.serialize(), "after tick");
    assert.deepEqual(after.state.enabledFeatureStates, [{
      feature: "graze", stateVersion: 1, payload: { count: retained[tick]!.length, bulletIds: retained[tick] },
    }]);
    assert.deepEqual(assertSerializeOk(restored.value.serialize(), "after restored tick"), after);
  }
});

test("retires a grazed id on the exact collision or cleanup tick while keeping the cumulative count", () => {
  const cases = [
    // x は 12 → 8 → 4 と近づき、tick 2 に被弾する。
    { game: loadGrazeStage([16], { speedX: -4 }), goneAt: 2 },
    // y は 408 から 480 までが有効で、tick 10 に 488 になり画面の下で消える。
    { game: loadGrazeStage([10], { speedY: 8 }), goneAt: 10 },
  ];
  for (const { game, goneAt } of cases) {
    const before = serializeAfter(game, goneAt);
    assert.deepEqual(before.state.enabledFeatureStates[0]!.payload, { count: 1, bulletIds: [3] });
    const restored = game.restore(before);
    assert.ok(restored.ok);
    const frame = assertTickOk(restored.value.tick(createEmptyInputFrame(goneAt)), "tick removing the bullet");
    assert.equal(frame.state.entities.some((entity) => entity.kind === "enemyBullet"), false);
    const after = assertSerializeOk(restored.value.serialize(), "after removal");
    assert.deepEqual(after.state.enabledFeatureStates[0]!.payload, { count: 1, bulletIds: [] });
    assert.ok(game.restore(after).ok);
    assertInvalid(game, after, { count: 1, bulletIds: [3] });
  }
});

test("restores repeated grazes without retaining any bullet ids", () => {
  const game = loadGrazeStage([10], { oncePerBullet: false });
  const snapshot = serializeAfter(game, 6);
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]!.payload, { count: 6, bulletIds: [] });
  const restored = game.restore(snapshot);
  assert.ok(restored.ok);
  const frame = assertTickOk(restored.value.tick(createEmptyInputFrame(6)), "next graze");
  assert.equal(frame.state.features?.grazeCount, 7);
  assertInvalid(game, snapshot, { count: 6, bulletIds: [3] });
  assertInvalid(game, snapshot, { count: 7, bulletIds: [] });
});

test("bounds repeated grazes by the age of each active bullet even when spawns are delayed", () => {
  const definition = createGrazeStageDefinition([12, 10], { oncePerBullet: false });
  const stage = definition.content.stages[0]!;
  stage.timeline = stage.timeline.map((step, index) => ({ ...step, tick: 60 + index }));
  const loaded = createDanmakuCore({ features: [grazeFeature] }).load(definition);
  assert.ok(loaded.ok);
  const game = loaded.value;
  assertInvalid(game, serializeAfter(game, 61), { count: 61, bulletIds: [] });
  const snapshot = serializeAfter(game, 62);
  assert.ok(game.restore(snapshot).ok);
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]!.payload, { count: 3, bulletIds: [] });
  assertInvalid(game, snapshot, { count: 4, bulletIds: [] });
});

test("rejects a tracked bullet whose entire lifetime falls within post-hit invincibility", () => {
  const definition = createGrazeStageDefinition([0, 12]);
  const stage = definition.content.stages[0]!;
  stage.timeline = stage.timeline.map((step, tick) => ({ ...step, tick }));
  definition.content.players[0]!.life.invincibleTicksAfterHit = 3;
  const loaded = createDanmakuCore({ features: [grazeFeature] }).load(definition);
  assert.ok(loaded.ok);
  const snapshot = serializeAfter(loaded.value, 3);
  assert.ok(loaded.value.restore(snapshot).ok);
  assertInvalid(loaded.value, snapshot, { count: 1, bulletIds: [5] });
});

test("restores first-tick grazes after invincibility ends and does not count the tick it expires", () => {
  // tick 0 に被弾。tick 1、2 に出た弾は無敵中なので、tick 3 に出た弾と一緒に初めて数える。
  const definition = createGrazeStageDefinition([0, 12, -12, 11]);
  const stage = definition.content.stages[0]!;
  stage.timeline = stage.timeline.map((step, tick) => ({ ...step, tick }));
  const loaded = createDanmakuCore({ features: [grazeFeature] }).load(definition);
  assert.ok(loaded.ok);
  const game = loaded.value;
  const during = serializeAfter(game, 2);
  assert.ok(game.restore(during).ok);
  assertInvalid(game, during, { count: 1, bulletIds: [5] });
  const before = serializeAfter(game, 3);
  assert.deepEqual(before.state.enabledFeatureStates[0]!.payload, { count: 0, bulletIds: [] });
  const source = game.restore(before);
  assert.ok(source.ok);
  const frame = assertTickOk(source.value.tick(createEmptyInputFrame(3)), "after invincibility");
  assert.equal(frame.state.features?.grazeCount, 3);
  const after = assertSerializeOk(source.value.serialize(), "after invincibility");
  assert.deepEqual(after.state.enabledFeatureStates[0]!.payload, { count: 3, bulletIds: [5, 7, 9] });
  const restored = game.restore(after);
  assert.ok(restored.ok, JSON.stringify(restored.ok ? null : restored.errors));
  const next = assertTickOk(restored.value.tick(createEmptyInputFrame(4)), "after restore");
  assert.equal(next.state.features?.grazeCount, 3);
});

test("retains both grazed bullets when an identical enemy replaces its defeated predecessor", () => {
  const definition = createGrazeStageDefinition([0, 0]);
  const stage = definition.content.stages[0]!;
  stage.timeline = stage.timeline.map((step, index) => ({
    tick: index * 2,
    action: { ...step.action, position: { x: 192, y: 380 } },
  }));
  definition.content.patterns[0]!.fireOnSpawn = { bullet: "bullet.red_small", offset: { x: 0, y: 8 } };
  definition.content.playerShots[0]!.damage = 10;
  const loaded = createDanmakuCore({ features: [grazeFeature] }).load(definition);
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  assertTickOk(session.tick(createShotInputFrame(0)), "first spawn and defeat");
  assertTickOk(session.tick(createEmptyInputFrame(1)), "between spawns");
  assertTickOk(session.tick(createEmptyInputFrame(2)), "second spawn");
  const snapshot = assertSerializeOk(session.serialize(), "after respawn");
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]!.payload, { count: 2, bulletIds: [3, 6] });
  const restored = loaded.value.restore(snapshot);
  assert.ok(restored.ok);
  const next = assertTickOk(restored.value.tick(createEmptyInputFrame(3)), "both bullets in the ring");
  assert.equal(next.state.features?.grazeCount, 2);
  assert.deepEqual(next, assertTickOk(session.tick(createEmptyInputFrame(3)), "original tick"));
});

test("restores the grazed pattern bullet of a defeated enemy alongside its drops", () => {
  const definition = createDroppingEnemyDefinition({ keepRunning: false });
  const loaded = createDanmakuCore({ features: [pickupFeature, grazeFeature] }).load({
    ...definition,
    enabledFeatures: ["pickup", "graze"],
    content: {
      ...definition.content,
      players: [{ ...definition.content.players[0]!, graze: { radius: 12, oncePerBullet: true } }],
      patterns: [{
        id: "pattern.none", version: 1,
        steps: [{ fire: { bullet: "bullet.red_small", angleDeg: 90, speed: 8 } }],
      }],
    },
  });
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  // tick 0 の撃破時に敵弾 (3) が y=388、pickup (5〜7) が y=380。tick 1 に同じ弾が自機に当たる。
  const first = assertTickOk(session.tick(createShotInputFrame(0)), "defeat");
  assert.equal(first.state.features?.grazeCount, 1);
  assert.equal(first.state.features?.pickups?.length, 3);
  const snapshot = assertSerializeOk(session.serialize(), "with pickups");
  assert.deepEqual(snapshot.state.enabledFeatureStates.map((state) => state.feature), ["graze", "pickup"]);
  const restored = loaded.value.restore(snapshot);
  assert.ok(restored.ok, JSON.stringify(restored.ok ? null : restored.errors));
  const input = createEmptyInputFrame(1);
  const second = assertTickOk(restored.value.tick(input), "restored hit");
  assert.deepEqual(second, assertTickOk(session.tick(input), "hit"));
  assert.equal(second.state.player.lives, 2);
  assert.equal(second.state.features?.grazeCount, 1);
});

test("rejects a missing graze and a new bullet outside the ring substituted for a grazed one", () => {
  const game = loadGrazeStage([8, 17]);
  const snapshot = serializeAfter(game, 1);
  assertInvalid(game, snapshot, { count: 0, bulletIds: [] });
  assertInvalid(game, snapshot, { count: 1, bulletIds: [5] });
  assertInvalid(game, snapshot, { count: 2, bulletIds: [4, 5] });
});

test("rejects malformed graze state, impossible counts and ids that are not distinct active bullets", () => {
  const game = loadGrazeStage([8, 10]);
  assertInvalid(game, serializeAfter(game, 0), { count: 1, bulletIds: [] });
  const snapshot = serializeAfter(game, 1);
  assert.ok(game.restore(snapshot).ok);
  const invalid: SerializedJsonValue[] = [
    null,
    { count: 2 },
    { count: 2, bulletIds: [4, 5], extra: false },
    { count: 2, bulletIds: "4,5" },
    { count: -1, bulletIds: [] },
    { count: 2.5, bulletIds: [4, 5] },
    { count: Number.MAX_SAFE_INTEGER, bulletIds: [4, 5] },
    { count: 3, bulletIds: [4, 5] },
    { count: 1, bulletIds: [4, 5] },
    { count: 2, bulletIds: [4, 4] },
    { count: 2, bulletIds: [5, 4] },
    { count: 2, bulletIds: [1, 4] },
    { count: 2, bulletIds: [2, 4] },
    { count: 2, bulletIds: [4, snapshot.nextEntityId] },
  ];
  for (const payload of invalid) {
    assertInvalid(game, snapshot, payload);
  }
});
