import assert from "node:assert/strict";
import test from "node:test";

import {
  createDanmakuCore,
  type CoreErrorCode, type CoreResult, type ReplayMetadata, type ReplayPlayback, type SerializedReplayPlaybackState,
} from "../index.ts";
import { createEmptyInputFrame } from "../input/input-frame.ts";
import { createClearedByExitDefinition, createLastLifeHitDefinition } from "../test-support/definitions.ts";
import { createMoveInputFrame, createShotInputFrame } from "../test-support/input-frames.ts";

function value<T>(result: CoreResult<T>): T {
  if (!result.ok) {
    assert.fail(JSON.stringify(result.errors));
  }
  return result.value;
}

function expectError(result: CoreResult<unknown>, code: CoreErrorCode): void {
  assert.equal(result.ok, false);
  assert.equal(result.errors[0]?.code, code);
}

const metadata: ReplayMetadata = {
  coreVersion: "0.0.0",
  schemaVersion: "1",
  contentVersion: "shooting-sample@content.0",
  inputFormatVersion: "1",
  stageId: "stage.stage_01",
  difficulty: "normal",
  playerId: "player.default",
  enabledFeatures: [],
  seed: "seed-1",
};

function recording(): ReplayPlayback {
  return {
    metadata,
    inputs: [
      createMoveInputFrame(0, -1, 1, ["focus"]), createShotInputFrame(1), createEmptyInputFrame(2),
      createMoveInputFrame(3, 1, 0, []), createEmptyInputFrame(4), createEmptyInputFrame(5),
    ],
  };
}

const game = value(createDanmakuCore().load(createClearedByExitDefinition()));

test("plays each accepted input once, preserving frames, events and state through every resume point", () => {
  const replay = recording();
  const { stageId, difficulty, playerId, seed } = metadata;
  const live = value(game.startStage({ stageId, difficulty, playerId, seed }));
  const continuous = value(game.createReplayPlayback(replay));
  let resumed = value(game.createReplayPlayback(replay));
  for (const input of replay.inputs) {
    const checkpoint = value(resumed.serialize());
    assert.ok(Object.isFrozen(checkpoint));
    assert.equal(checkpoint.replayCursor, input.tick);
    assert.deepEqual(checkpoint, { ...value(live.serialize()), replayCursor: input.tick });
    resumed = value(game.restoreReplayPlayback(replay, JSON.parse(JSON.stringify(checkpoint))));
    const expected = value(live.tick(input));
    const frame = value(continuous.tick());
    assert.ok(Object.isFrozen(frame));
    assert.deepEqual(frame, { ...expected, replayFinished: input.tick === 5 });
    assert.deepEqual(value(resumed.tick()), frame);
    assert.deepEqual(value(resumed.serialize()), value(continuous.serialize()));
  }

  const terminal = value(continuous.serialize());
  assert.deepEqual(terminal, { ...value(live.serialize()), replayCursor: 6 });
  assert.equal(terminal.state.stageStatus, "stageCleared");
  for (const session of [continuous, resumed, value(game.restoreReplayPlayback(replay, terminal))]) {
    expectError(session.tick(), "replay.ended");
    assert.deepEqual(value(session.serialize()), terminal);
  }
});

test("returns the one-tick game over once without adding a gameplay event", () => {
  const loaded = value(createDanmakuCore().load(createLastLifeHitDefinition()));
  const replay = value(loaded.createReplayPlayback({ metadata, inputs: [createEmptyInputFrame(0)] }));
  const frame = value(replay.tick());
  assert.equal(frame.replayFinished, true);
  assert.equal(frame.state.status, "gameOver");
  const { stageId, difficulty, seed } = metadata;
  const live = value(loaded.startStage({ stageId, difficulty, seed }));
  assert.deepEqual(frame.events, value(live.tick(createEmptyInputFrame(0))).events);
  expectError(replay.tick(), "replay.ended");
});

test("checks playback metadata, versions, stage availability and feature order before playing", () => {
  const replay = recording();
  const start = (overrides: Partial<ReplayMetadata>) =>
    game.createReplayPlayback({ ...replay, metadata: { ...metadata, ...overrides } });
  const bestEffort = start({ coreVersion: "0.1.0-rc.1" });
  assert.ok(bestEffort.ok);
  assert.deepEqual(bestEffort.warnings.map((item) => item.code), ["replay.coreVersionMismatch"]);
  assert.deepEqual(value(bestEffort.value.tick()), value(value(start({})).tick()));
  for (const invalid of [
    { seed: "" }, { coreVersion: "beta" }, { playerId: "enemy.test" }, { seed: 1 }, { extra: "x" },
    { enabledFeatures: ["graze", "bomb"] }, { enabledFeatures: ["bomb", "bomb"] },
    { enabledFeatures: [{}] }, { enabledFeatures: ["unknown"] }, { enabledFeatures: new Array(1) },
  ]) {
    expectError(start(invalid as Partial<ReplayMetadata>), "replay.metadataInvalid");
  }
  for (const mismatch of [
    { coreVersion: "1.0.0" }, { schemaVersion: "2" }, { contentVersion: "unrelated" },
    { inputFormatVersion: "2" }, { enabledFeatures: ["bomb"] },
  ] as const) {
    expectError(start(mismatch), "replay.incompatible");
  }
  expectError(start({ stageId: "stage.missing" }), "stage.notFound");
  expectError(start({ playerId: "player.missing" }), "player.notFound");
  expectError(start({ difficulty: "hard" }), "difficulty.notSupported");
  expectError(game.createReplayPlayback(null as unknown as ReplayPlayback), "replay.metadataInvalid");
});

test("validates the entire dense input stream up front and never reads accessors", () => {
  const first = createEmptyInputFrame(0);
  const second = createEmptyInputFrame(1);
  let accessed = false;
  const accessor = Object.defineProperty([first, second], "1", {
    get() { accessed = true; return second; },
  });
  for (const inputs of [
    null, [second], [first, first], [first, createEmptyInputFrame(2)], [first, null], [first, , second], accessor,
    [first, { ...second, axes: { moveX: 2, moveY: 0 } }], [first, { ...second, pressed: ["bomb"] }],
    [first, { ...second, held: ["switchAffinity"] }], [first, { ...second, unknown: true }],
  ]) {
    expectError(game.createReplayPlayback({ metadata, inputs } as ReplayPlayback), "replay.invalidInputs");
  }
  assert.equal(accessed, false);
});

test("retains a private input snapshot when callers change the original data", () => {
  const source = structuredClone(recording());
  const replay = value(game.createReplayPlayback(source));
  source.inputs[0]!.axes.moveX = 1;
  source.inputs[1]!.tick = 99;
  const expected = value(game.createReplayPlayback(recording()));
  for (let i = 0; i < 6; i += 1) {
    assert.deepEqual(replay.tick(), expected.tick());
  }
});

test("reports missing and surplus inputs at their first divergent tick and keeps the error", () => {
  const { inputs } = recording();
  expectError(game.createReplayPlayback({ metadata, inputs: [] }), "replay.truncated");
  for (const [stream, end, code] of [
    [inputs.slice(0, 3), 2, "replay.truncated"],
    [[...inputs, createEmptyInputFrame(6)], 5, "replay.extraInputs"],
  ] as const) {
    const session = value(game.createReplayPlayback({ metadata, inputs: stream }));
    for (let tick = 0; tick < end; tick += 1) {
      assert.equal(value(session.tick()).replayFinished, false);
    }
    const failure = session.tick();
    expectError(failure, code);
    assert.deepEqual(session.tick(), failure);
    assert.deepEqual(session.serialize(), failure);
  }
});

test("rejects checkpoints with a bad cursor, incompatible state or a different seed or past input", () => {
  const replay = recording();
  const session = value(game.createReplayPlayback(replay));
  value(session.tick());
  const state = value(session.serialize());
  for (const forged of [
    null, undefined, { ...state, replayCursor: -1 }, { ...state, replayCursor: 0 },
    { ...state, replayCursor: 7, expectedTick: 7 },
  ]) {
    expectError(game.restoreReplayPlayback(replay, forged as SerializedReplayPlaybackState), "replay.invalidCheckpoint");
  }
  expectError(game.restoreReplayPlayback(replay, { ...state, coreVersion: "0.0.1" }), "state.coreVersionMismatch");
  let accessed = false;
  const hidden = Object.defineProperty({ ...state.state }, "extra", { get() { accessed = true; } });
  expectError(game.restoreReplayPlayback(replay, { ...state, state: hidden }), "state.invalidShape");
  const accessor = Object.defineProperty({ ...state }, "replayCursor", { get() { accessed = true; return 1; } });
  expectError(game.restoreReplayPlayback(replay, accessor), "replay.invalidCheckpoint");
  assert.equal(accessed, false);
  expectError(game.restoreReplayPlayback({ ...replay, metadata: { ...metadata, seed: "other" } }, state), "replay.invalidCheckpoint");
  expectError(game.restoreReplayPlayback({
    ...replay, inputs: [createEmptyInputFrame(0), ...replay.inputs.slice(1)],
  }, state), "replay.invalidCheckpoint");
  expectError(game.restoreReplayPlayback({ metadata, inputs: replay.inputs.slice(0, 1) }, state), "replay.truncated");
  assert.deepEqual(value(session.serialize()), state);
});
