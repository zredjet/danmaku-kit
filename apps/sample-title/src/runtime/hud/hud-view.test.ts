import assert from "node:assert/strict";
import test from "node:test";

import { createTestFrame } from "../../test-support/game-frames.ts";
import { buildHudView, buildLoadingHudView, formatLives } from "./hud-view.ts";

const frame = createTestFrame(120, { lives: 2, score: 300 });

test("shows score and lives from the frame state only during a stage", () => {
  assert.deepEqual(buildHudView("DANMAKU KIT", "playing", frame), { score: 300, grazeCount: null, lives: 2, banner: null });
  assert.deepEqual(buildHudView("DANMAKU KIT", "stageStarting", null), {
    score: null,
    grazeCount: null,
    lives: null,
    banner: { title: "READY", detail: null, tone: "info" },
  });
  assert.deepEqual(buildHudView("DANMAKU KIT", "title", frame), {
    score: null,
    grazeCount: null,
    lives: null,
    banner: { title: "DANMAKU KIT", detail: "Press Enter to start", tone: "info" },
  });
});

test("shows the first graze onward through pause and stage results, hiding zero and disabled counts", () => {
  for (const grazeCount of [0, 12]) {
    const withGraze = { ...frame, state: { ...frame.state, features: { grazeCount } } };
    assert.equal(buildHudView("DANMAKU KIT", "title", withGraze).grazeCount, null);
    for (const state of ["playing", "paused", "stageCleared", "gameOver"] as const) {
      assert.equal(buildHudView("DANMAKU KIT", state, frame).grazeCount, null);
      assert.equal(buildHudView("DANMAKU KIT", state, withGraze).grazeCount, grazeCount === 0 ? null : grazeCount);
    }
  }
});

test("shows optional bomb, affinity and rank status from the current frame", () => {
  const features = { bombCount: 2, bombInvincibleTicksRemaining: 10, affinity: "red", affinityCooldownTicksRemaining: 3, rank: 1.126 };
  const active = { ...frame, state: { ...frame.state, features } };
  assert.deepEqual(buildHudView("DANMAKU KIT", "playing", active).status, {
    bomb: "[X] BOMB 2 · GUARD",
    affinity: "RED",
    switching: true,
    rank: "RANK 1.13",
  });
  assert.equal(buildHudView("DANMAKU KIT", "title", active).status, undefined);
  assert.deepEqual(buildHudView("DANMAKU KIT", "paused", { ...frame, state: { ...frame.state, features: { bombCount: 0 } } }).status, {
    bomb: "[X] BOMB 0",
    affinity: "",
    switching: false,
    rank: "",
  });
});

test("names each waiting state and the stage results", () => {
  assert.deepEqual(
    (["booting", "loading", "paused", "stageCleared", "gameOver", "result"] as const).map((state) => buildHudView("DANMAKU KIT", state, frame).banner),
    [
      { title: "LOADING", detail: null, tone: "info" },
      { title: "LOADING", detail: null, tone: "info" },
      { title: "PAUSED", detail: "Press P or Esc to resume", tone: "info" },
      { title: "STAGE CLEAR", detail: "Press Enter to return to the title", tone: "success" },
      { title: "GAME OVER", detail: "Press Enter to return to the title", tone: "danger" },
      null,
    ],
  );
  assert.deepEqual(buildHudView("DANMAKU KIT", "gameOver", frame).score, 300);
});

test("shows the loading progress in the loading banner", () => {
  assert.deepEqual(buildLoadingHudView("assets 50%"), {
    score: null,
    grazeCount: null,
    lives: null,
    banner: { title: "LOADING", detail: "assets 50%", tone: "info" },
  });
});

test("marks each life and switches to a count for many lives", () => {
  assert.deepEqual([formatLives(0), formatLives(3), formatLives(5)], ["LIVES ", "LIVES ▲▲▲", "LIVES ▲▲▲▲▲"]);
  assert.equal(formatLives(60_000), "LIVES ▲×60000");
});
