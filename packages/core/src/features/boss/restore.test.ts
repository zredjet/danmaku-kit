import assert from "node:assert/strict";
import test from "node:test";

import type { LoadedGame, SerializedGameState, SerializedJsonValue } from "@danmaku-kit/core";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { createBossDefinition, loadBossGame } from "./test-support/definition.ts";

function shootThrough(game: LoadedGame, lastTick: number): SerializedGameState {
  const session = startStageFromLoadedGame(game);
  for (let tick = 0; tick <= lastTick; tick++) {
    assertTickOk(session.tick({ ...createEmptyInputFrame(tick), held: ["shot"] }), "shot");
  }
  const snapshot = assertSerializeOk(session.serialize(), "checkpoint");
  const result = game.restore(snapshot);
  assert.ok(result.ok, JSON.stringify(result.ok ? null : result.errors));
  assert.deepEqual(assertSerializeOk(result.value.serialize(), "restored"), snapshot);
  return snapshot;
}

function replaceBoss(snapshot: SerializedGameState, payload: SerializedJsonValue, stateVersion = 1): SerializedGameState {
  const enabledFeatureStates = snapshot.state.enabledFeatureStates.map((entry) =>
    entry.feature === "boss" ? { ...entry, stateVersion, payload } : entry);
  return { ...snapshot, state: { ...snapshot.state, enabledFeatureStates } };
}

function reject(game: LoadedGame, snapshot: SerializedGameState, code = "state.invalidShape") {
  const result = game.restore(snapshot);
  assert.ok(!result.ok, JSON.stringify(snapshot.state.enabledFeatureStates));
  assert.equal(result.errors[0]?.code, code);
}

const middle = { tick: 0, phase: 1 };
const final = { tick: 3, phase: 2 };
const active = { status: "active", entityId: 2, endTick: null, changes: [middle, final] };
const defeated = { ...active, status: "defeated", endTick: 6 };

test("restore checks the boss payload version, spawn tick, runtime ID, current HP and active runner", () => {
  const game = loadBossGame();
  reject(game, replaceBoss(shootThrough(game, -1), { ...active, changes: [] }));
  const snapshot = shootThrough(game, 4);
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]?.payload, active);
  reject(game, replaceBoss(snapshot, active, 2), "state.featureMismatch");
  for (const payload of [
    null, { ...active, extra: 1 }, { ...active, status: "invalid" },
    { ...active, entityId: 3 }, { ...active, entityId: -1 }, { ...active, entityId: null },
    { ...active, endTick: 4 }, { ...active, status: "defeated", endTick: 4 },
  ]) reject(game, replaceBoss(snapshot, payload));
  const { state } = snapshot;
  reject(game, { ...snapshot, state: {
    ...state, patternRunnerStates: [{ ...state.patternRunnerStates[0]!, patternId: "pattern.east" }],
  } });
  reject(game, { ...snapshot, state: {
    ...state, runtimeEntities: state.runtimeEntities.map((entity) => entity.kind === "enemy" ? { ...entity, hp: 10 } : entity),
  } });
});

test("an aligned HP and phase edit cannot invent damage before any shot or bomb", () => {
  const game = loadBossGame();
  const saved = shootThrough(game, 0);
  // tick 0 に命中したショットは画面上にない。発射していないという履歴だけが他の値と矛盾する。
  const forged = { ...saved, state: {
    ...saved.state,
    runtimeEntities: saved.state.runtimeEntities.map((item) =>
      item.kind === "player" ? { ...item, nextShotAllowedTick: 0 } : item),
  } };
  reject(game, forged);
});

test("restore checks phase history against its bounds, chronology and surviving old bullets", () => {
  const game = loadBossGame();
  const snapshot = shootThrough(game, 4);
  for (const changes of [
    [], [middle], [final], [middle, middle], [middle, { ...final, tick: 0 }],
    [middle, { ...final, tick: 5 }], [middle, { ...final, tick: 2.5 }],
    [middle, { ...final, phase: 3 }], [{ ...middle, phase: 0 }, final],
    [middle, { ...final, extra: 0 }],
    // 現在の HP と runner が一致しても、tick 1 に残っている北向きの弾は初期形態から出せない。
    [{ ...middle, tick: 1 }, final],
  ]) reject(game, replaceBoss(snapshot, { ...active, changes }));
});

test("restore checks the end tick, final score and escape against the path even after the boss is gone", () => {
  const game = loadBossGame();
  const snapshot = shootThrough(game, 6);
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]?.payload, defeated);
  for (const payload of [
    active, { ...defeated, entityId: 3 }, { ...defeated, endTick: 5 }, { ...defeated, endTick: 7 },
    { ...defeated, changes: [middle, { ...final, tick: 6 }] }, { ...defeated, status: "escaped" },
  ]) reject(game, replaceBoss(snapshot, payload));
  reject(game, { ...snapshot, state: { ...snapshot.state, score: 0 } });

  const definition = createBossDefinition();
  definition.content.stages[0]!.timeline[0]!.action.position.y = -63;
  definition.content.paths[0]!.segments = [{ type: "velocity", duration: 1, velocity: { x: 0, y: -2 } }];
  const escapeGame = loadBossGame(definition);
  const escaped = shootThrough(escapeGame, 0);
  const forged = replaceBoss(escaped, { ...defeated, changes: [], endTick: 0 });
  reject(escapeGame, { ...forged, state: { ...forged.state, stageStatus: "stageCleared", score: snapshot.state.score } });
});

test("a stage without a boss has null state even when the feature is registered and enabled", () => {
  const definition = createBossDefinition();
  delete definition.content.stages[0]!.boss;
  const game = loadBossGame(definition);
  const snapshot = shootThrough(game, 4);
  assert.equal(snapshot.state.enabledFeatureStates[0]?.payload, null);
  reject(game, replaceBoss(snapshot, active));
});

test("restore applies the rank at spawn to every phase's runner and projectiles", () => {
  const definition = createBossDefinition();
  definition.enabledFeatures = ["boss", "rank"];
  definition.defaultRankRuleId = "rank.demo";
  definition.content.features = { rankRules: [{
    id: "rank.demo", version: 1, enabled: true, initial: 2, min: 1, max: 3,
    modifiers: { scoreGain: 0, playerDeath: 0 },
    appliesTo: { enemyHp: false, fireInterval: true, bulletSpeed: true },
  }] };
  const game = loadBossGame(definition);
  for (const tick of [0, 3, 4, 6]) {
    const snapshot = shootThrough(game, tick);
    const bullets = snapshot.state.runtimeEntities.filter((entity) => entity.kind === "enemyBullet");
    assert.equal(bullets[0]?.velocity.x, 2);
    if (tick >= 3) assert.equal(bullets[1]?.velocity.y, -2);
    if (tick >= 4) assert.equal(bullets.at(-1)?.velocity.x, -2);
  }
});
