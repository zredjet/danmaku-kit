import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore } from "@danmaku-kit/core";
import type {
  GameDefinition,
  GameplayActionId,
  LoadedGame,
  SerializedJsonValue,
  StageSession,
} from "@danmaku-kit/core";
import { affinityFeature } from "@danmaku-kit/core/features/affinity";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";
import { createEmptyInputFrame } from "../../basic/input/input-frame.ts";
import { assertSerializeOk, assertTickOk, startStageFromLoadedGame } from "../../basic/test-support/stage-harness.ts";
import { enableInternalTestHooksForTestFile } from "../../basic/test-support/internal-test-hooks.ts";
import { captureHeadlessDebugStateForTest } from "../../basic/testing/debug-state.ts";
import { createDanmakuCoreWithTestingHooksForTest } from "../../basic/testing/testing-hooks.ts";
import { createAffinityDefinition } from "./test-support/definition.ts";

enableInternalTestHooksForTestFile();

function load(definition: GameDefinition): LoadedGame {
  const result = createDanmakuCore({ features: [affinityFeature, grazeFeature] }).load(definition);
  assert.ok(result.ok, JSON.stringify(result.ok ? null : result.errors));
  return result.value;
}

function advance(session: StageSession, tick: number, ...pressed: GameplayActionId[]) {
  return assertTickOk(session.tick({ ...createEmptyInputFrame(tick), pressed }), `tick ${tick}`);
}

/** tick 0 に自機と同じ高さで、指定した x 方向の距離に敵弾を出す。 */
function withBullets(affinity: string | undefined, offsets: readonly number[]): GameDefinition {
  const definition = createAffinityDefinition();
  const { bullets, stages, patterns } = definition.content;
  if (affinity !== undefined) {
    bullets[0]!.affinity = affinity;
  }
  const action = stages[0]!.timeline[0]!.action;
  stages[0]!.timeline = offsets.map((offset) => ({
    tick: 0, action: { ...action, position: { x: 192 + offset, y: 360 } },
  }));
  patterns[0]!.fireOnSpawn = { bullet: bullets[0]!.id, offset: { x: 0, y: 40 }, velocity: { x: 0, y: 0 } };
  return definition;
}

test("includes affinity and the last switch in the state hash and records the absorption batch", () => {
  const core = createDanmakuCoreWithTestingHooksForTest("0.0.0", {}, [affinityFeature]);
  const loaded = core.load(withBullets("red", [0, 6]));
  assert.ok(loaded.ok);
  const session = startStageFromLoadedGame(loaded.value);
  advance(session, 0, "switchAffinity");
  const captured = captureHeadlessDebugStateForTest(session);
  assert.ok(captured.ok);
  assert.equal(captured.value.dump.eventCounts!.affinitySwitched, 1);
  assert.equal(captured.value.dump.eventCounts!.bulletsAbsorbed, 1);
  assert.equal(captured.value.dump.stateHash, "fbd03814bb4bf614");
});

test("rejects switch input without advancing a title that has registered but disabled affinity", () => {
  const session = startStageFromLoadedGame(load(createMinimumDefinition()));
  for (const field of ["held", "pressed", "released"]) {
    const result = session.tick({ ...createEmptyInputFrame(0), [field]: ["switchAffinity"] });
    assert.ok(!result.ok);
    assert.equal(result.errors[0]!.code, "input.invalidShape");
  }
  assert.equal(advance(session, 0).state.features?.affinity, undefined);
});

test("resolves contact against the switched affinity on the same tick and never absorbs neutral bullets", () => {
  for (const [affinity, change, absorbed] of [
    ["red", true, true], ["red", false, false], ["blue", true, false], ["blue", false, true],
    ["none", true, false], [undefined, false, false],
  ] as const) {
    const game = load(withBullets(affinity, [0]));
    const session = startStageFromLoadedGame(game);
    const frame = change ? advance(session, 0, "switchAffinity") : advance(session, 0);
    assert.equal(frame.state.features?.affinity, change ? "red" : "blue");
    assert.equal(frame.state.player.lives, absorbed ? 3 : 2);
    assert.equal(frame.state.entities.some((entity) => entity.kind === "enemyBullet"), false);
    assert.equal(frame.events.some((event) => event.type === "playerHit"), !absorbed);
    assert.deepEqual(frame.events.filter((event) => event.type === "bulletsAbsorbed"), absorbed
      ? [{ type: "bulletsAbsorbed", tick: 0, bulletIds: [3] }] : []);
    assert.ok(game.restore(assertSerializeOk(session.serialize(), "after contact")).ok);
  }
});

test("absorbs a batch before graze and leaves matching bullets outside the hit radius available for graze", () => {
  const definition = withBullets("red", [0, 7, 8, -16, 17]);
  definition.enabledFeatures = ["graze", "affinity"];
  definition.content.players[0]!.graze = { radius: 12, oncePerBullet: true };
  const game = load(definition);
  const session = startStageFromLoadedGame(game);
  const frame = advance(session, 0, "switchAffinity");
  assert.deepEqual(frame.events.filter(({ type }) =>
    type === "affinitySwitched" || type === "bulletsAbsorbed" || type === "playerGrazed"), [
    { type: "affinitySwitched", tick: 0, affinity: "red" },
    { type: "bulletsAbsorbed", tick: 0, bulletIds: [7, 8] },
    { type: "playerGrazed", tick: 0, bulletIds: [9, 10], total: 2 },
  ]);
  assert.equal(frame.state.player.lives, 3);
  assert.equal(frame.state.score, 0);
  assert.deepEqual(frame.state.entities.filter((entity) => entity.kind === "enemyBullet").map(({ id }) => id), [9, 10, 11]);
  const restored = game.restore(assertSerializeOk(session.serialize(), "after absorb and graze"));
  assert.ok(restored.ok);
  const next = advance(restored.value, 1);
  assert.equal(next.state.features?.grazeCount, 2);
  assert.deepEqual(next, advance(session, 1));
});

test("uses the player's affinity at impact for double damage and preserves the firing interval across a switch", () => {
  for (const [enemyAffinity, change, defeated] of [
    ["blue", true, true], ["blue", false, false], ["red", true, false], ["red", false, true],
    ["none", true, false], [undefined, false, false],
  ] as const) {
    const definition = createAffinityDefinition();
    if (enemyAffinity !== undefined) {
      definition.content.enemies[0]!.affinity = enemyAffinity;
    }
    // 弾は y=392, 384 と進む。敵との距離が 22 から 14 になり tick 1 で命中する。
    const stage = definition.content.stages[0]!;
    stage.timeline = [{ tick: 0, action: { ...stage.timeline[0]!.action, position: { x: 192, y: 370 } } }];
    const game = load(definition);
    const session = startStageFromLoadedGame(game);
    const shot = advance(session, 0, "shot");
    assert.ok(shot.state.entities.some((entity) => entity.kind === "playerShot"));
    const restored = game.restore(assertSerializeOk(session.serialize(), "mid-flight"));
    assert.ok(restored.ok);
    const input: GameplayActionId[] = change ? ["shot", "switchAffinity"] : ["shot"];
    const impact = advance(session, 1, ...input);
    assert.deepEqual(advance(restored.value, 1, ...input), impact);
    assert.equal(impact.events.some((event) => event.type === "playerShotsSpawnedBatch"), false);
    assert.equal(impact.state.score, defeated ? 100 : 0);
    const snapshot = assertSerializeOk(session.serialize(), "after impact");
    const enemy = snapshot.state.runtimeEntities.find((entity) => entity.kind === "enemy");
    assert.equal(enemy?.hp, defeated ? undefined : 5);
    assert.ok(game.restore(snapshot).ok);
  }
});

test("counts down through restore, ignores held input and accepts a new edge exactly at the boundary", () => {
  const game = load(createAffinityDefinition());
  let session = startStageFromLoadedGame(game);
  for (const [tick, cooldown] of [2, 1, 0, 2, 1, 0, 0].entries()) {
    const frame = tick === 6
      ? assertTickOk(session.tick({ ...createEmptyInputFrame(tick), held: ["switchAffinity"] }), "held only")
      : advance(session, tick, "switchAffinity");
    assert.equal(frame.state.features?.affinityCooldownTicksRemaining, cooldown);
    assert.equal(frame.state.features?.affinity, tick < 3 ? "red" : "blue");
    assert.equal(frame.events.some((event) => event.type === "affinitySwitched"), tick === 0 || tick === 3);
    const restored = game.restore(assertSerializeOk(session.serialize(), "during cooldown"));
    assert.ok(restored.ok);
    session = restored.value;
  }
});

test("rejects unknown affinities and switches impossible within the elapsed time and cooldown", () => {
  const game = load(createAffinityDefinition());
  const session = startStageFromLoadedGame(game);
  advance(session, 0, "switchAffinity");
  const snapshot = assertSerializeOk(session.serialize(), "after switch");
  assert.deepEqual(snapshot.state.enabledFeatureStates[0]!.payload, { affinity: "red", lastSwitchTick: 0 });
  assert.ok(game.restore(snapshot).ok);
  const invalid: readonly SerializedJsonValue[] = [
    null, { affinity: "blue" }, { affinity: "blue", lastSwitchTick: null, extra: true },
    { affinity: "green", lastSwitchTick: 0 }, { affinity: "red", lastSwitchTick: null },
    { affinity: "blue", lastSwitchTick: 0 }, { affinity: "red", lastSwitchTick: 1 },
    { affinity: "red", lastSwitchTick: -1 }, { affinity: "red", lastSwitchTick: 0.5 },
  ];
  for (const payload of invalid) {
    const enabledFeatureStates = [{ ...snapshot.state.enabledFeatureStates[0]!, payload }];
    const result = game.restore({ ...snapshot, state: { ...snapshot.state, enabledFeatureStates } });
    assert.ok(!result.ok, JSON.stringify(payload));
    assert.equal(result.errors[0]!.code, "state.invalidShape");
  }
});

test("rejects a surviving matching bullet on restore and absorbs it when switching during hit invincibility", () => {
  // 赤弾 2 発のうち被弾で 1 発だけ消える。赤に切り替えていたなら両方とも吸収されている。
  const game = load(withBullets("red", [0, 0]));
  const session = startStageFromLoadedGame(game);
  const frame = advance(session, 0);
  assert.equal(frame.state.entities.filter((entity) => entity.kind === "enemyBullet").length, 1);
  const snapshot = assertSerializeOk(session.serialize(), "after hit");
  assert.ok(game.restore(snapshot).ok);
  const payload = { affinity: "red", lastSwitchTick: 0 };
  const enabledFeatureStates = [{ ...snapshot.state.enabledFeatureStates[0]!, payload }];
  const result = game.restore({ ...snapshot, state: { ...snapshot.state, enabledFeatureStates } });
  assert.ok(!result.ok);
  assert.equal(result.errors[0]!.code, "state.invalidShape");
  assert.deepEqual(advance(session, 1, "switchAffinity").events.filter((event) => event.type === "bulletsAbsorbed"), [
    { type: "bulletsAbsorbed", tick: 1, bulletIds: [5] },
  ]);
});
