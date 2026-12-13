import assert from "node:assert/strict";
import test from "node:test";

import type { GameFrame, InputFrame, StageSession } from "@danmaku-kit/core";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { enableInternalTestHooksForTestFile } from "../../basic/test-support/internal-test-hooks.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { captureHeadlessDebugStateForTest } from "../../basic/testing/debug-state.ts";
import { createDanmakuCoreWithTestingHooksForTest } from "../../basic/testing/testing-hooks.ts";
import { SCORE_SMALL_PICKUP } from "../pickup/test-support/pickup-definitions.ts";
import { createBossDefinition, loadBossGame } from "./test-support/definition.ts";

enableInternalTestHooksForTestFile();

function shoot(tick: number): InputFrame {
  return { ...createEmptyInputFrame(tick), held: ["shot"] };
}

function save(session: StageSession) {
  return assertSerializeOk(session.serialize(), "boss checkpoint");
}

function events(frame: GameFrame) {
  return frame.events.filter(({ type }) => type.startsWith("boss"));
}

test("warns at the scheduled tick, tracks the specific spawned id and leaves a phase-free attack unchanged", () => {
  const definition = createBossDefinition(3);
  delete definition.content.stages[0]!.boss!.phases;
  const game = loadBossGame(definition);
  const session = startStageFromLoadedGame(game);
  // tick 0 の自機弾に ID 2 が割り当てられる。
  const first = assertTickOk(session.tick(shoot(0)), "before warning");
  assert.deepEqual(events(first), []);
  assert.deepEqual(first.state.features?.boss, {
    enemyId: "enemy.scout", entityId: null, spawnTick: 3, status: "pending", phaseId: null,
  });
  const restored = game.restore(save(session));
  assert.ok(restored.ok);
  const warning = assertTickOk(restored.value.tick(createEmptyInputFrame(1)), "warning");
  assert.deepEqual(events(warning), [{ type: "bossWarning", tick: 1, enemyId: "enemy.scout", spawnTick: 3 }]);
  assert.deepEqual(events(assertTickOk(restored.value.tick(createEmptyInputFrame(2)), "after warning")), []);
  const arrival = assertTickOk(restored.value.tick(shoot(3)), "arrival");
  assert.deepEqual(events(arrival), [{ type: "bossAppeared", tick: 3, enemyId: "enemy.scout", entityId: 3, phaseId: null }]);
  assert.equal(arrival.state.features?.boss?.entityId, 3);
  assert.equal(save(restored.value).state.patternRunnerStates[0]?.patternId, "pattern.east");
  assert.ok(game.restore(save(restored.value)).ok);
});

test("changes attacks on the tick after each threshold, preserving earlier bullets, hash, replay and restore", () => {
  const core = createDanmakuCoreWithTestingHooksForTest("0.0.0", {}, [bossFeature]);
  const loaded = core.load(createBossDefinition());
  assert.ok(loaded.ok);
  const game = loaded.value;
  const session = startStageFromLoadedGame(game);
  const frames: GameFrame[] = [];
  const inputs = Array.from({ length: 7 }, (_, tick) => shoot(tick));
  let resumed = startStageFromLoadedGame(game);
  for (const input of inputs) {
    const frame = assertTickOk(session.tick(input), "original");
    frames.push(frame);
    assert.deepEqual(assertTickOk(resumed.tick(input), "resumed"), frame);
    const snapshot = save(session);
    assert.deepEqual(snapshot, save(resumed));
    const restored = game.restore(JSON.parse(JSON.stringify(snapshot)));
    assert.ok(restored.ok, JSON.stringify(restored.ok ? null : restored.errors));
    resumed = restored.value;
    assert.deepEqual(save(resumed), snapshot);
    if (input.tick === 3) {
      const debug = captureHeadlessDebugStateForTest(session);
      assert.ok(debug.ok);
      assert.equal(debug.value.dump.eventCounts?.bossPhaseChanged, 1);
      assert.equal(debug.value.dump.stateHash, "01e664cd2ce05ef6");
      const other = captureHeadlessDebugStateForTest(resumed);
      assert.ok(other.ok);
      assert.equal(other.value.dump.stateHash, debug.value.dump.stateHash);
      assert.deepEqual(snapshot.state.patternRunnerStates[0]?.payload, { cursor: 0, waitRemaining: 0 });
    }
  }
  assert.deepEqual(frames.flatMap(events), [
    { type: "bossAppeared", tick: 0, enemyId: "enemy.scout", entityId: 2, phaseId: "opening" },
    { type: "bossPhaseChanged", tick: 0, enemyId: "enemy.scout", entityId: 2, phaseId: "middle" },
    { type: "bossPhaseChanged", tick: 3, enemyId: "enemy.scout", entityId: 2, phaseId: "final" },
    { type: "bossDefeated", tick: 6, enemyId: "enemy.scout", entityId: 2 },
  ]);
  const final = save(session);
  assert.equal(final.state.stageStatus, "stageCleared");
  // 先頭と末尾の向き、各 tick の移動後も前の形態の弾が残ることを確認する。
  const bullets = final.state.runtimeEntities.filter((entity) => entity.kind === "enemyBullet");
  assert.deepEqual(bullets.map((bullet) => bullet.velocity.x), [1, 0, 0, 0, -1, -1, -1]);
  assert.deepEqual(bullets.map((bullet) => bullet.spawnPosition.x), [192, 192.5, 193, 193.5, 194, 194.5, 195]);
  const { coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures } = final;
  const replay = {
    metadata: { coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures, seed: "seed-1" },
    inputs,
  };
  let playback = game.createReplayPlayback(replay);
  for (const [index, frame] of frames.entries()) {
    assert.ok(playback.ok);
    const played = playback.value.tick();
    assert.ok(played.ok);
    assert.deepEqual(played.value, { ...frame, replayFinished: index === frames.length - 1 });
    if (index === 3) {
      const saved = playback.value.serialize();
      assert.ok(saved.ok);
      playback = game.restoreReplayPlayback(replay, saved.value);
    }
  }
});

test("jumps directly to the final phase, suppresses changes on death and gives losing the last life priority", () => {
  for (const [damage, contact] of [[11, false], [15, false], [15, true]] as const) {
    const definition = createBossDefinition();
    definition.content.playerShots[0]!.damage = damage;
    if (contact) {
      definition.content.players[0]!.life.initialLives = 1;
      definition.content.stages[0]!.timeline[0]!.action.position.y = 390;
    }
    const game = loadBossGame(definition);
    const session = startStageFromLoadedGame(game);
    const frame = assertTickOk(session.tick(shoot(0)), "hit on arrival");
    const dead = damage === 15;
    assert.deepEqual(events(frame).map(({ type }) => type), ["bossAppeared", dead ? "bossDefeated" : "bossPhaseChanged"]);
    assert.equal(frame.state.features?.boss?.phaseId, dead ? "opening" : "final");
    assert.equal(frame.state.status, contact ? "gameOver" : dead ? "stageCleared" : "playing");
    assert.ok(game.restore(save(session)).ok);
  }
});

test("distinguishes a path departure from defeat and retains ordinary stage clearing when boss is disabled", () => {
  for (const enabled of [true, false]) {
    const definition = createBossDefinition();
    const stage = definition.content.stages[0]!;
    stage.timeline[0]!.action.position.y = -63;
    definition.content.paths[0]!.segments = [{ type: "velocity", duration: 1, velocity: { x: 0, y: -2 } }];
    if (!enabled) {
      delete stage.boss;
      definition.enabledFeatures = [];
    }
    const game = loadBossGame(definition);
    const session = startStageFromLoadedGame(game);
    const frame = assertTickOk(session.tick(createEmptyInputFrame(0)), "departure");
    assert.equal(frame.state.player.lives, 3);
    assert.equal(frame.state.status, enabled ? "gameOver" : "stageCleared");
    assert.deepEqual(events(frame).map(({ type }) => type), enabled ? ["bossAppeared", "bossEscaped"] : []);
    assert.equal(frame.state.score, 0);
    assert.ok(game.restore(save(session)).ok);
  }
});

test("a bomb and shot resolve together before the phase check, and a pickup still postpones stage clear", () => {
  const definition = createBossDefinition();
  definition.enabledFeatures = ["boss", "bomb", "pickup"];
  definition.content.players[0]!.bomb = { definition: "bomb.test" };
  definition.content.enemies[0]!.drops = [{ pickup: SCORE_SMALL_PICKUP.id, count: 1, spread: 0 }];
  definition.content.features = {
    pickups: [SCORE_SMALL_PICKUP],
    bombs: [{
      id: "bomb.test", version: 1, asset: "enemy.scout", cost: 1, invincibleTicks: 3,
      inventory: { initialBombs: 1, maxBombs: 1, refill: { type: "none" } },
      effects: [{ type: "damageEnemies", damage: 10, radius: "fullScreen" }],
    }],
  };
  const game = loadBossGame(definition);
  const session = startStageFromLoadedGame(game);
  const frame = assertTickOk(session.tick({ ...shoot(0), pressed: ["bomb"] }), "combined damage");
  assert.deepEqual(events(frame).map(({ type }) => type), ["bossAppeared", "bossDefeated"]);
  assert.equal(frame.state.status, "playing");
  assert.equal(frame.state.features?.pickups?.length, 1);
  const resumed = game.restore(save(session));
  assert.ok(resumed.ok);
  for (let tick = 1; tick < 60; tick++) {
    const next = assertTickOk(resumed.value.tick(createEmptyInputFrame(tick)), "pickup delay");
    assert.deepEqual(events(next), []);
    if (next.state.status === "stageCleared") {
      assert.ok(game.restore(save(resumed.value)).ok);
      return;
    }
  }
  assert.fail("pickup did not release stage clear");
});
