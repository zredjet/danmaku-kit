import assert from "node:assert/strict";
import test from "node:test";

import { loadSampleTitleGame } from "../../test-support/sample-title-game.ts";
import { buildHudView } from "../hud/hud-view.ts";
import { KeyboardInputAdapter } from "../input/keyboard-input.ts";
import { StageLoop } from "../loop/stage-loop.ts";
import { GameShell } from "./game-shell.ts";
import { recordPlayback } from "./replay.ts";

async function createPlayer() {
  const content = {
    loadedGame: await loadSampleTitleGame(),
    stage: { stageId: "stage.stage_01", difficulty: "normal" } as const,
  };
  let seeds = 0;
  const shell = new GameShell({
    ...content, nextSeed: () => `replay-${++seeds}`, input: new KeyboardInputAdapter(), startDurationMs: 1, recordInputs: true,
  });
  shell.beginLoading();
  shell.finishLoading();
  const advance = (ms: number) => {
    const step = shell.advance(ms);
    if (!step.ok) {
      assert.fail(JSON.stringify(step.errors));
    }
    return step;
  };
  const press = (code: string) => {
    for (const type of ["keydown", "keyup"]) {
      assert.ok(shell.handleKeyEvent({ code, type, repeat: false, metaKey: false }));
    }
  };
  const finish = () => {
    for (let count = 0; count < 1000; count += 1) {
      const step = advance(100);
      if (step.lifecycle.state === "gameOver" || step.lifecycle.state === "stageCleared") {
        return step;
      }
    }
    assert.fail("the stage did not end");
  };
  return { shell, advance, press, finish, content };
}

test("records and replays the sample stage without browser hooks, retaining only the last complete live run", async () => {
  const { shell, advance, press, finish, content } = await createPlayer();
  press("KeyV");
  const initial = advance(0);
  assert.equal(initial.lifecycle.state, "title");
  assert.equal(initial.replay, null);
  assert.equal(buildHudView("DANMAKU KIT", "title", null, initial.replay).banner?.detail, "Press Enter to start");

  press("Enter");
  assert.equal(advance(1).lifecycle.state, "playing");
  press("KeyX");
  shell.handleKeyEvent({ type: "keydown", code: "ShiftLeft", repeat: false, metaKey: false });
  advance(40);
  shell.handleKeyEvent({ type: "keyup", code: "ShiftLeft", repeat: false, metaKey: false });
  const end = finish();
  assert.equal(end.replay, "available");
  assert.equal(end.seed, "replay-1");
  const live = shell.replayRecord();
  assert.ok(live);
  assert.equal(live.inputs.length, end.frame!.tick + 1);
  assert.ok(end.droppedTicksTotal > 0);

  press("KeyV");
  const first = advance(17);
  assert.equal(first.lifecycle.state, "replayPlayback");
  assert.equal(first.replay, "playback");
  assert.equal(first.stageChanged, true);
  assert.equal(first.seed, end.seed);
  assert.deepEqual(first.latestInput, live.inputs[0]);
  assert.deepEqual(first.latestInput?.held, ["focus"]);
  assert.match(buildHudView("DANMAKU KIT", "replayPlayback", first.frame, first.replay).replayLabel!, /REPLAY/);
  shell.loseFocus();
  shell.regainFocus();
  const paused = advance(1000);
  assert.deepEqual(paused.lifecycle, { state: "paused", pausedFrom: "replayPlayback" });
  assert.equal(paused.ticks, 0);
  assert.equal(buildHudView("DANMAKU KIT", "paused", paused.frame, paused.replay).banner?.title, "REPLAY PAUSED");
  press("KeyP");
  assert.equal(advance(0).lifecycle.state, "replayPlayback");
  press("KeyC");
  press("KeyZ");
  const played = finish();
  assert.equal(played.replay, "playback");
  assert.equal(played.lifecycle.state, end.lifecycle.state);
  assert.deepEqual(played.frame?.state, end.frame?.state);
  assert.deepEqual(played.frame?.events, end.frame?.events);
  assert.deepEqual(shell.replayRecord(), live);

  press("Enter");
  assert.equal(advance(0).lifecycle.state, "title");
  assert.equal(shell.replayRecord(), null);
  press("KeyV");
  assert.equal(advance(17).frame?.tick, 0);
  press("Enter");
  assert.equal(advance(0).lifecycle.state, "title");
  press("Enter");
  assert.equal(advance(1).seed, "replay-2");
  press("KeyV");
  assert.equal(advance(17).lifecycle.state, "playing");
  finish();
  press("KeyV");
  assert.equal(advance(17).seed, "replay-2");
  shell.replaceContent(content);
  const reloaded = advance(1);
  assert.equal(reloaded.replay, null);
  assert.equal(reloaded.seed, "replay-3");
  assert.equal(reloaded.lifecycle.state, "playing");
});

test("restores playback during bomb invincibility and affinity cooldown, then reaches the same complete stage state", async () => {
  const game = await loadSampleTitleGame();
  const seed = "checkpoint";
  const stage = game.startStage({ stageId: "stage.stage_01", difficulty: "normal", seed });
  assert.ok(stage.ok);
  const input = new KeyboardInputAdapter();
  const loop = new StageLoop(stage.value, input, { recordInputs: true });
  for (let tick = 0; !loop.ended && tick < 5000; tick += 1) {
    if (tick === 135 || tick === 150) {
      for (const code of tick === 135 ? ["KeyX", "KeyC"] : ["KeyC"]) {
        for (const type of ["keydown", "keyup"]) {
          input.handleKeyEvent({ type, code, repeat: false, metaKey: false });
        }
      }
    }
    assert.ok(loop.stepTick().ok);
  }
  const record = recordPlayback(seed, loop);
  assert.ok(record);
  const playback = game.createReplayPlayback(record);
  assert.ok(playback.ok);
  for (let tick = 0; tick <= 135; tick += 1) {
    const result = playback.value.tick();
    assert.ok(result.ok);
    if (tick === 135) {
      const { features } = result.value.state;
      assert.ok(features?.bombInvincibleTicksRemaining);
      assert.ok(features.affinityCooldownTicksRemaining);
    }
  }
  const checkpoint = playback.value.serialize();
  assert.ok(checkpoint.ok);
  const restored = game.restoreReplayPlayback(record, checkpoint.value);
  if (!restored.ok) {
    assert.fail(JSON.stringify(restored.errors));
  }
  for (let tick = checkpoint.value.replayCursor; tick < record.inputs.length; tick += 1) {
    assert.deepEqual(restored.value.tick(), playback.value.tick());
  }
  const final = restored.value.serialize();
  const live = loop.serialize();
  assert.ok(final.ok && live.ok);
  assert.deepEqual(final.value, { ...live.value, replayCursor: record.inputs.length });
});
