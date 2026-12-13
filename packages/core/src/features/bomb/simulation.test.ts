import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { BombDefinition, GameDefinition, InputFrame, LoadedGame } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { parseInputFrame } from "../../basic/input/parse-input-frame.ts";
import { enableInternalTestHooksForTestFile } from "../../basic/test-support/internal-test-hooks.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame, startMinimumStage } from "../../basic/test-support/stage-harness.ts";
import { captureHeadlessDebugStateForTest } from "../../basic/testing/debug-state.ts";
import { createDanmakuCoreWithTestingHooksForTest } from "../../basic/testing/testing-hooks.ts";
import { createGrazeStageDefinition } from "../graze/test-support/graze-stage.ts";
import { createDroppingEnemyDefinition } from "../pickup/test-support/pickup-definitions.ts";

enableInternalTestHooksForTestFile();

const bomb: BombDefinition = {
  id: "bomb.test", version: 1, asset: "player.default", cost: 2,
  inventory: { initialBombs: 5, maxBombs: 5, refill: { type: "none" } },
  invincibleTicks: 2,
  effects: [
    { type: "clearBullets", target: "enemyBullet", radius: "fullScreen", scorePerBullet: 5 },
    { type: "damageEnemies", damage: 1, radius: "fullScreen" },
    { type: "emitEvent", event: "bombUsed" },
  ],
};

function withBomb(definition: GameDefinition, options = bomb): GameDefinition {
  const { content } = definition;
  return {
    ...definition, enabledFeatures: ["bomb", ...definition.enabledFeatures],
    content: {
      ...content,
      players: [{ ...content.players[0]!, bomb: { definition: options.id } }],
      features: { ...content.features, bombs: [options] },
    },
  };
}

function load(definition: GameDefinition): LoadedGame {
  const result = createDanmakuCore({ features: [bombFeature, grazeFeature, pickupFeature] }).load(definition);
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}

function press(tick: number, pressed: InputFrame["pressed"] = ["bomb"]): InputFrame {
  return { ...createEmptyInputFrame(tick), pressed };
}

test("only enabled optional inputs are accepted in every action list and normalized in replay order", () => {
  const session = startMinimumStage();
  for (const key of ["held", "pressed", "released"]) {
    for (const action of ["bomb", "switchAffinity"]) {
      const result = session.tick({ ...createEmptyInputFrame(0), [key]: [action] });
      assert.ok(!result.ok && result.errors[0]!.code === "input.invalidShape");
    }
  }
  assertTickOk(session.tick(createEmptyInputFrame(0)), "rejected input does not consume tick 0");
  const actions = parseInputFrame(press(0, ["switchAffinity", "focus", "bomb", "shot"]), ["bomb", "affinity"]);
  assert.ok(actions.ok);
  assert.deepEqual(actions.value.pressed, ["shot", "focus", "bomb", "switchAffinity"]);
  assert.equal(parseInputFrame(press(0, ["bomb", "bomb"]), ["bomb"]).ok, false);
});

test("consumes cost only on press, leaves insufficient inventory untouched and resumes from a checkpoint", () => {
  const game = load(withBomb(createGrazeStageDefinition([0, 12])));
  const session = startStageFromLoadedGame(game);
  const frame = assertTickOk(session.tick(press(0, ["bomb", "shot"])), "bomb and shot");
  assert.deepEqual(frame.events.map((event) => event.type), [
    "stageStarted", "bombUsed", "entitySpawned", "entitySpawned", "enemyBulletsSpawnedBatch",
    "playerShotsSpawnedBatch", "bulletsCleared", "scoreChanged", "tickAdvanced",
  ]);
  assert.deepEqual(frame.state.features, { bombCount: 3, bombInvincibleTicksRemaining: 1, grazeCount: 0 });
  assert.equal(frame.state.player.lives, 3);
  assert.equal(frame.state.score, 10);
  assert.deepEqual(frame.events.find((e) => e.type === "bulletsCleared")?.bulletIds, [4, 5]);
  const snapshot = assertSerializeOk(session.serialize(), "after bomb");
  const restored = game.restore(snapshot);
  assert.ok(restored.ok);
  const counts = [];
  for (const input of [{ ...createEmptyInputFrame(1), held: ["bomb"] as const }, press(2), press(3), press(4)]) {
    const advanced = assertTickOk(session.tick(input), "continued");
    assert.deepEqual(assertTickOk(restored.value.tick(input), "restored"), advanced);
    counts.push([advanced.state.features!.bombCount, advanced.state.features!.bombInvincibleTicksRemaining]);
  }
  assert.deepEqual(counts, [[3, 0], [1, 1], [1, 0], [1, 0]]);
  const invalid: Record<string, number | boolean | null>[] = [
    { count: 4, lastUseTick: 0 }, { count: 1, lastUseTick: 0 }, { count: 5, lastUseTick: 0 },
    { count: 3, lastUseTick: 1 }, { count: 3, lastUseTick: 0, extra: true }, { count: 3, lastUseTick: null },
  ];
  for (const payload of invalid) {
    const enabledFeatureStates = snapshot.state.enabledFeatureStates.map((state) => state.feature === "bomb" ? { ...state, payload } : state);
    const result = game.restore({ ...snapshot, state: { ...snapshot.state, enabledFeatureStates } });
    assert.ok(!result.ok && result.errors[0]!.code === "state.invalidShape");
  }
});

test("retains immune bullets, suppresses grazing and damage for exactly the configured ticks", () => {
  const definition = withBomb(createGrazeStageDefinition([0, 12]));
  definition.content.bullets[0]!.clearOnBomb = false;
  const game = load(definition);
  const session = startStageFromLoadedGame(game);
  for (const tick of [0, 1, 2]) {
    const input = tick === 0 ? press(tick) : createEmptyInputFrame(tick);
    const frame = assertTickOk(session.tick(input), "immune bullet");
    assert.equal(frame.state.score, 0);
    assert.equal(frame.state.player.lives, tick < 2 ? 3 : 2);
    assert.equal(frame.state.features!.grazeCount, tick < 2 ? 0 : 1);
    assert.ok(game.restore(assertSerializeOk(session.serialize(), "during protection")).ok);
  }
});

test("resolves shot damage before the bomb, defeating each enemy and spawning its drops exactly once", () => {
  for (const hp of [10, 11]) {
    const definition = withBomb(createDroppingEnemyDefinition());
    definition.content.enemies[0]!.hp = hp;
    const game = load(definition);
    const session = startStageFromLoadedGame(game);
    const frame = assertTickOk(session.tick(press(0, ["shot", "bomb"])), "overlapping damage");
    assert.equal(frame.state.score, 100);
    assert.equal(frame.state.features!.pickups!.length, 3);
    assert.equal(frame.events.filter((event) => event.type === "entityDestroyed" && event.entityKind === "enemy").length, 1);
    assert.equal(frame.events.filter((event) => event.type === "scoreChanged").length, 1);
    const restored = game.restore(assertSerializeOk(session.serialize(), "after drops"));
    assert.ok(restored.ok);
    assert.deepEqual(restored.value.tick(press(1)), session.tick(press(1)));
  }
});

test("rejects a surviving cleared bullet or a recent hit during the last bomb", () => {
  for (const offset of [0, 20]) {
    const game = load(withBomb(createGrazeStageDefinition([offset])));
    const session = startStageFromLoadedGame(game);
    assertTickOk(session.tick(createEmptyInputFrame(0)), "spawn");
    assertTickOk(session.tick(createEmptyInputFrame(1)), "after spawn");
    const snapshot = assertSerializeOk(session.serialize(), "no bomb");
    assert.ok(game.restore(snapshot).ok);
    const enabledFeatureStates = snapshot.state.enabledFeatureStates.map((state) =>
      state.feature === "bomb" ? { ...state, payload: { count: 3, lastUseTick: 0 } } : state);
    const result = game.restore({ ...snapshot, state: { ...snapshot.state, enabledFeatureStates } });
    assert.ok(!result.ok && result.errors[0]!.code === "state.invalidShape");
    assert.match(result.errors[0]!.message, offset === 0 ? /hit during bomb/ : /cleared enemy bullet/);
  }
});

test("includes inventory and bomb protection in the state hash and headless events", () => {
  const core = createDanmakuCoreWithTestingHooksForTest("0.0.0", {}, [bombFeature, grazeFeature]);
  const loaded = core.load(withBomb(createGrazeStageDefinition([0, 12])));
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  assertTickOk(session.tick(press(0)), "bomb");
  const capture = captureHeadlessDebugStateForTest(session);
  assert.ok(capture.ok);
  assert.equal(capture.value.dump.eventCounts!.bombUsed, 1);
  assert.equal(capture.value.dump.eventCounts!.bulletsCleared, 1);
  assert.equal(capture.value.dump.stateHash, "3bf947eee2255ebf");
});
