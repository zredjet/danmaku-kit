import assert from "node:assert/strict";
import test from "node:test";

import { Campaign } from "./campaign.ts";
import { recordInput } from "../input/record-input.ts";

const stages = ["stage.first", "stage.second"] as const;
const clear = { stageId: stages[0], status: "stageCleared", score: 11640 } as const;

test("only a clear on the current stage advances an immutable campaign", () => {
  const progress = Campaign.start(stages);
  for (const invalid of [
    undefined, { ...clear, status: "playing" }, { ...clear, status: "gameOver" }, { ...clear, stageId: stages[1] },
  ] as const) {
    assert.equal(progress.canAdvance(invalid), false);
    assert.throws(() => progress.next(invalid));
  }
  const second = progress.next(clear);
  assert.equal(progress.carried, 0);
  assert.equal(second.carried, clear.score);
  assert.equal(second.stageId, stages[1]);
  assert.equal(second.canAdvance({ ...clear, stageId: stages[1] }), false);
  assert.equal(progress.next({ ...clear, score: 0 }).carried, 0);
  assert.throws(() => progress.next({ ...clear, score: -1 }));
});

test("practice and single stage titles have no next stage", () => {
  assert.equal(Campaign.start(stages, "practice").canAdvance(clear), false);
  assert.equal(Campaign.start([stages[0]]).canAdvance(clear), false);
  assert.throws(() => Campaign.start([]));
  for (const index of [-1, 1.5, 2]) assert.throws(() => Campaign.start(stages, "practice", index));
});

test("mutable inputs are captured at tick acceptance, before the adapter reuses them", () => {
  const source = { tick: 0, axes: { moveX: 0 as const, moveY: 1 as const }, held: ["shot" as const], pressed: [], released: [] };
  const frame = recordInput(source);
  source.held.length = 0;
  source.tick++;
  assert.equal(frame.tick, 0);
  assert.deepEqual(frame.held, ["shot"]);
  assert.ok(Object.isFrozen(frame.axes) && Object.isFrozen(frame.held));
  assert.equal(recordInput(frame), frame);
});
