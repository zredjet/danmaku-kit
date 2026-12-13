import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { GameDefinition, InputFrame, RankRule, SerializedGameState } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { rankFeature } from "@danmaku-kit/core/features/rank";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { enableInternalTestHooksForTestFile } from "../../basic/test-support/internal-test-hooks.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { captureHeadlessDebugStateForTest } from "../../basic/testing/debug-state.ts";
import { createDanmakuCoreWithTestingHooksForTest } from "../../basic/testing/testing-hooks.ts";

enableInternalTestHooksForTestFile();

function rankedStage(enabled = true): GameDefinition {
  const minimum = createMinimumDefinition();
  const { content } = minimum;
  const rule: RankRule = {
    id: "rank.test", version: 1, enabled: true, min: 0.5, max: 2, initial: 1,
    modifiers: { scoreGain: 0.02, playerDeath: -1.5 },
    appliesTo: { bulletSpeed: true, fireInterval: true, enemyHp: false },
  };
  const step = content.stages[0]!.timeline[0]!.action;
  const spawn = (tick: number, pattern: typeof step.pattern, x: number, y: number) => ({
    tick, action: { ...step, position: { x, y }, pattern },
  });
  // 初弾で倒せる敵と、同じ pattern を前後の tick に撃つ 2 体。tick 1 に fireOnSpawn も重ねる。
  content.stages[0]!.timeline = [
    spawn(0, "pattern.none", 192, 380),
    spawn(0, "pattern.loop", 50, 40),
    spawn(1, "pattern.loop", 100, 40),
    spawn(1, "pattern.first", 150, 40),
  ];
  content.playerShots[0]!.damage = 10;
  content.patterns = [
    ...content.patterns,
    { id: "pattern.loop", version: 1, steps: [
      { wait: 4 }, { fire: { bullet: "bullet.red_small", angleDeg: 90, speed: 2 } }, { loop: 0 },
    ] },
    { id: "pattern.first", version: 1, fireOnSpawn: { bullet: "bullet.red_small", offset: { x: 0, y: 0 }, velocity: { x: 2, y: 6 } } },
  ];
  if (enabled) {
    minimum.enabledFeatures = ["rank"];
    minimum.defaultRankRuleId = rule.id;
    content.features = { rankRules: [rule] };
  }
  return minimum;
}

function load(definition: GameDefinition) {
  const loaded = createDanmakuCore({ features: [rankFeature, bombFeature] }).load(definition);
  assert.ok(loaded.ok, JSON.stringify(loaded));
  return loaded.value;
}

function input(tick: number): InputFrame {
  return { ...createEmptyInputFrame(tick), pressed: tick === 0 ? ["shot"] : [] };
}

test("locks speed and frequency at spawn, matches the restore schedule every tick and keeps disabled timing", () => {
  for (const enabled of [true, false]) {
    const game = load(rankedStage(enabled));
    const session = startStageFromLoadedGame(game);
    const fired: number[][] = [];
    for (let tick = 0; tick < 10; tick += 1) {
      const restored = game.restore(assertSerializeOk(session.serialize(), "checkpoint"));
      assert.ok(restored.ok, JSON.stringify(restored));
      const frame = assertTickOk(session.tick(input(tick)), "live");
      assert.deepEqual(assertTickOk(restored.value.tick(input(tick)), "restored"), frame);
      assert.equal(frame.state.features?.rank, enabled ? 2 : undefined);
      const saved = assertSerializeOk(session.serialize(), "after firing");
      for (const bullet of saved.state.runtimeEntities) {
        if (bullet.kind === "enemyBullet" && bullet.ageTicks === 1) {
          fired.push([tick, bullet.spawnPosition.x, bullet.velocity.y]);
        }
      }
    }
    assert.deepEqual(fired, enabled ? [
      [1, 150, 8], [3, 100, 4], [4, 50, 2], [5, 100, 4], [7, 100, 4], [8, 50, 2], [9, 100, 4],
    ] : [
      [1, 150, 6], [4, 50, 2], [5, 100, 2], [8, 50, 2], [9, 100, 2],
    ]);
  }
});

test("combines score and death or bomb before clamping, including silent bombs and the lower bound", () => {
  for (const useBomb of [false, true]) {
    const definition = rankedStage();
    const { content } = definition;
    content.patterns[0]!.fireOnSpawn = { bullet: "bullet.red_small", offset: { x: 0, y: 20 } };
    if (useBomb) {
      definition.enabledFeatures = ["bomb", "rank"];
      content.players[0]!.bomb = { definition: "bomb.silent" };
      content.features!.bombs = [{
        id: "bomb.silent", version: 1, asset: "player.default", cost: 1, invincibleTicks: 1, effects: [],
        inventory: { initialBombs: 2, maxBombs: 2, refill: { type: "none" } },
      }];
      content.features!.rankRules![0]!.modifiers.bombUse = -1.25;
    }
    const game = load(definition);
    const session = startStageFromLoadedGame(game);
    const frame = assertTickOk(session.tick({ ...input(0), pressed: useBomb ? ["shot", "bomb"] : ["shot"] }), "hit and defeat");
    assert.equal(frame.state.score, 100);
    assert.equal(frame.state.player.lives, useBomb ? 3 : 2);
    assert.equal(frame.state.features!.rank, useBomb ? 1.75 : 1.5);
    assert.equal(frame.events.filter((event) => event.type === "rankChanged").length, 1);
    assert.ok(game.restore(assertSerializeOk(session.serialize(), "combined")).ok);
    if (useBomb) {
      const hit = assertTickOk(session.tick(input(1)), "protection ends");
      assert.equal(hit.state.features!.rank, 0.5);
      assert.ok(game.restore(assertSerializeOk(session.serialize(), "lower bound")).ok);
    }
  }
});

test("rejects malformed, impossible and mismatched rank histories including active runner assignments", () => {
  const game = load(rankedStage());
  const session = startStageFromLoadedGame(game);
  for (let tick = 0; tick < 5; tick += 1) {
    assertTickOk(session.tick(input(tick)), "live");
  }
  const saved = assertSerializeOk(session.serialize(), "after rank change");
  const entry = saved.state.enabledFeatureStates[0]!;
  const valid = { value: 2, enemyIds: [2, 3, 5, 6], spawnRanks: [1, 1, 2, 2] };
  assert.deepEqual(entry.payload, valid);
  const patches: Record<string, number | number[]>[] = [
    { value: 2.1 }, { value: 1 }, { extra: 0 }, { enemyIds: [2, 3, 5] }, { enemyIds: [2, 3, 4, 5] },
    { enemyIds: [2, 3, 5, 5] }, { spawnRanks: [2, 2, 2, 2] }, { spawnRanks: [1, 1, 1, 2] },
    { spawnRanks: [1, 1, 1, 1] }, { spawnRanks: [1, 1, 3, 3] },
  ];
  for (const patch of patches) {
    const state: SerializedGameState = {
      ...saved, state: { ...saved.state, enabledFeatureStates: [{ ...entry, payload: { ...valid, ...patch } }] },
    };
    const rejected = game.restore(state);
    assert.ok(!rejected.ok && rejected.errors[0]!.code === "state.invalidShape", JSON.stringify(patch));
  }
});

test("checks exact spawn ranks before and after a known bomb use without other changes", () => {
  const definition = rankedStage();
  definition.enabledFeatures = ["bomb", "rank"];
  const { content } = definition;
  // 弾速からは倍率を逆算できない状態で、使用 tick と出現履歴の照合を確かめる。
  content.patterns[2]!.fireOnSpawn!.velocity = { x: 0, y: 0 };
  content.features!.rankRules![0]!.modifiers.bombUse = -0.05;
  content.features!.bombs = [{
    id: "bomb.test", version: 1, asset: "player.default", cost: 1, invincibleTicks: 1, effects: [],
    inventory: { initialBombs: 1, maxBombs: 1, refill: { type: "none" } },
  }];
  content.players[0]!.bomb = { definition: "bomb.test" };
  const game = load(definition);
  const session = startStageFromLoadedGame(game);
  assertTickOk(session.tick({ ...input(0), pressed: ["bomb"] }), "bomb");
  assertTickOk(session.tick(input(1)), "new enemies");
  const saved = assertSerializeOk(session.serialize(), "after use");
  assert.ok(game.restore(saved).ok);
  const enabledFeatureStates = saved.state.enabledFeatureStates.map((state) => state.feature === "rank"
    ? { ...state, payload: { value: 0.95, enemyIds: [2, 3, 4, 5], spawnRanks: [1, 1, 0.951, 0.951] } }
    : state);
  const result = game.restore({ ...saved, state: { ...saved.state, enabledFeatureStates } });
  assert.ok(!result.ok && result.errors[0]!.code === "state.invalidShape");
  assert.match(result.errors[0]!.message, /known bomb tick/);
});

test("hashes the spawn history and the updated rank", () => {
  const core = createDanmakuCoreWithTestingHooksForTest("0.0.0", {}, [rankFeature]);
  const loaded = core.load(rankedStage());
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  assertTickOk(session.tick(input(0)), "opening");
  const captured = captureHeadlessDebugStateForTest(session);
  assert.ok(captured.ok);
  assert.equal(captured.value.dump.eventCounts!.rankChanged, 1);
  assert.equal(captured.value.dump.stateHash, "cd4667bd4175218d");
});
