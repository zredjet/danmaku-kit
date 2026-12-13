import assert from "node:assert/strict";
import test from "node:test";

import type { GameEvent } from "@danmaku-kit/core";

import { ImpactFeedback } from "./impact-feedback.ts";

const bomb: GameEvent = { type: "bombUsed", tick: 10, bombId: "bomb.default", bombCount: 2 };
const defeat = { type: "entityDestroyed", tick: 10, entityKind: "enemy", entityId: 12, reason: "defeated" } as GameEvent;
const player = { x: 192, y: 400 };
const still = { x: 0, y: 0 };

test("uses one short stop for an entire render frame of defeats and a bounded shake", () => {
  const impact = new ImpactFeedback();
  impact.observe("playing", [defeat, defeat], player);
  assert.deepEqual(impact.offset, { x: 1, y: 0 });
  assert.equal(impact.advance(15, "playing"), 0);
  assert.equal(impact.advance(15, "playing"), 10);
  assert.equal(impact.advance(50, "playing"), 50);
  assert.deepEqual(impact.offset, still);
  assert.equal(impact.pulse, null);
});

test("a bomb takes precedence over simultaneous defeats and no stopped time is replayed", () => {
  const impact = new ImpactFeedback();
  impact.observe("replayPlayback", [defeat, bomb], player);
  assert.deepEqual(impact.pulse, { id: "bomb.default", origin: player, progress: 0 });
  assert.equal(impact.advance(Number.NaN, "replayPlayback"), 0);
  for (let frame = 0; frame < 16; frame += 1) {
    const { x, y } = impact.offset;
    assert.ok(x * x + y * y <= 4);
    assert.equal(impact.advance(10, "replayPlayback"), frame < 5 ? 0 : 10);
  }
  assert.deepEqual(impact.offset, still);
  assert.equal(impact.pulse?.progress, 0.5);
  assert.equal(impact.advance(160, "replayPlayback"), 160);
  assert.equal(impact.pulse, null);
});

test("pause and stage transitions cancel impact effects, including a single-step bomb", () => {
  const impact = new ImpactFeedback();
  assert.equal(impact.advance(10_000, "paused"), 0);
  for (const state of ["paused", "title", "stageStarting", "stageCleared", "gameOver"] as const) {
    impact.observe("playing", [bomb], player);
    impact.observe(state, [bomb], player);
    assert.deepEqual(impact.offset, still);
    assert.equal(impact.pulse, null);
    assert.equal(impact.advance(16, "playing"), 16);
  }
});

test("reduced motion keeps the bomb cue without changing the camera or clock", () => {
  const impact = new ImpactFeedback(true);
  impact.observe("playing", [bomb], player);
  assert.deepEqual(impact.offset, still);
  assert.equal(impact.advance(16, "playing"), 16);
  assert.ok(impact.pulse);
});
