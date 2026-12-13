import assert from "node:assert/strict";
import test from "node:test";

import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { SCORE_SMALL_PICKUP } from "../pickup/test-support/pickup-definitions.ts";
import { createBossDefinition, loadBossGame } from "./test-support/definition.ts";

test("the defeated boss must have been allocated before the surviving enemy bullet on its spawn tick", () => {
  const definition = createBossDefinition(1);
  definition.content.playerShots[0]!.damage = 15;
  const game = loadBossGame(definition);
  const session = startStageFromLoadedGame(game);
  assertTickOk(session.tick(createEmptyInputFrame(0)), "before spawn");
  assertTickOk(session.tick({ ...createEmptyInputFrame(1), held: ["shot"] }), "defeat on arrival");
  const snapshot = assertSerializeOk(session.serialize(), "defeated");
  assert.ok(game.restore(snapshot).ok);
  const { state } = snapshot;
  assert.deepEqual(state.runtimeEntities.map(({ id }) => id), [1, 3]);
  const feature = state.enabledFeatureStates[0]!;
  const defeated = { status: "defeated", entityId: 2, endTick: 1, changes: [] };
  assert.deepEqual(feature.payload, defeated);
  // 4 は衝突で消えた自機弾の ID。生き残った弾 3 より後なので、この敵には使えない。
  const forged = { ...feature, payload: { ...defeated, entityId: 4 } };
  const restored = game.restore({ ...snapshot, state: { ...state, enabledFeatureStates: [forged] } });
  assert.ok(!restored.ok);
  assert.equal(restored.errors[0]?.code, "state.invalidShape");
});

test("a repeated stationary enemy after the defeated boss is matched to its later spawn", () => {
  const definition = createBossDefinition(3);
  const { enemies, paths, playerShots, stages } = definition.content;
  const stage = stages[0]!;
  delete stage.boss!.phases;
  paths[0]!.segments = [];
  playerShots[0]!.damage = 15;
  definition.content.patterns = [{ id: "pattern.none", version: 1 }];
  definition.content.enemies = [...enemies, { ...enemies[0]!, id: "enemy.twin" }];
  const boss = stage.timeline[0]!;
  boss.action.pattern = "pattern.none";
  const twin = { ...boss.action, enemy: "enemy.twin" } as const;
  stage.timeline = [{ tick: 0, action: twin }, boss, { tick: 4, action: twin }];

  const game = loadBossGame(definition);
  const session = startStageFromLoadedGame(game);
  for (let tick = 0; tick <= 4; tick++) {
    assertTickOk(session.tick({ ...createEmptyInputFrame(tick), held: ["shot"] }), "stationary enemies");
  }
  const snapshot = assertSerializeOk(session.serialize(), "after second twin");
  // 生存中の敵と位置や経路が一致する候補が 2 つ。ボスの ID 4 より後に採番されたのは tick 4 の敵だけ。
  assert.deepEqual(snapshot.state.runtimeEntities.map(({ id }) => id), [1, 6]);
  const restored = game.restore(snapshot);
  assert.ok(restored.ok, JSON.stringify(restored.ok ? null : restored.errors));
  assert.deepEqual(assertSerializeOk(restored.value.serialize(), "restored"), snapshot);
});

test("a pickup cannot reuse the defeated boss ID even when no projectiles have survived", () => {
  const definition = createBossDefinition(1);
  const stage = definition.content.stages[0]!;
  delete stage.boss!.phases;
  stage.timeline[0]!.action.pattern = "pattern.none";
  definition.content.patterns = [{ id: "pattern.none", version: 1 }];
  definition.content.playerShots[0]!.damage = 15;
  definition.enabledFeatures = ["boss", "pickup"];
  definition.content.features = { pickups: [SCORE_SMALL_PICKUP] };
  definition.content.enemies[0]!.drops = [{ pickup: SCORE_SMALL_PICKUP.id, count: 1, spread: 0 }];
  const game = loadBossGame(definition);
  const session = startStageFromLoadedGame(game);
  assertTickOk(session.tick(createEmptyInputFrame(0)), "before spawn");
  assertTickOk(session.tick({ ...createEmptyInputFrame(1), held: ["shot"] }), "drop on defeat");
  const snapshot = structuredClone(assertSerializeOk(session.serialize(), "pickup"));
  assert.ok(game.restore(snapshot).ok);
  const state = snapshot.state.enabledFeatureStates.find(({ feature }) => feature === "pickup")!;
  const { pickups } = state.payload as { pickups: { id: number }[] };
  assert.equal(pickups[0]!.id, 4);
  pickups[0]!.id = 2;
  const restored = game.restore(snapshot);
  assert.ok(!restored.ok);
  assert.equal(restored.errors[0]?.code, "state.invalidShape");
});
