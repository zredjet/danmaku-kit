import assert from "node:assert/strict";
import test from "node:test";

import { KeyboardInputAdapter } from "../runtime/input/keyboard-input.ts";
import { StageLoop } from "../runtime/loop/stage-loop.ts";
import { ImpactFeedback } from "../runtime/view/impact-feedback.ts";
import { expandInputScript, runHeadlessReplay, serializedStateDigest } from "../test-support/headless-replay.ts";
import { loadSampleTitleGame, startSampleTitleStage } from "../test-support/sample-title-game.ts";

const start = { stageId: "stage.stage_01", difficulty: "normal", seed: "defense" } as const;

test("clears the very first shot and awards the enemies and bullet once per bomb press", async () => {
  const { frames } = runHeadlessReplay(await loadSampleTitleGame(), start, expandInputScript([
    { fromTick: 0 },
    { fromTick: 135, held: ["bomb"] },
  ], 150));
  const bomb = frames[135]!;
  const events = frames.flatMap((frame) => frame.events);
  assert.equal(events.filter((event) => event.type === "bombUsed").length, 1);
  assert.equal(bomb.events.find((event) => event.type === "bulletsCleared")?.bulletIds.length, 1);
  assert.equal(bomb.state.entities.some((entity) => entity.kind === "enemyBullet"), false);
  assert.equal(bomb.state.features?.pickups?.length, 8);
  assert.equal(bomb.state.score, 4 * 50 + 10);
  assert.ok(bomb.state.features!.rank! < 1);
  const after = frames.at(-1)!.state.features!;
  assert.equal(after.bombCount, 2);
  assert.ok(after.bombInvincibleTicksRemaining! > 0);
});

test("absorbs the first wave's red shots after switching and takes damage in blue", async () => {
  const game = await loadSampleTitleGame();
  for (const red of [false, true]) {
    const { frames } = runHeadlessReplay(game, start, expandInputScript([{ fromTick: 0, held: red ? ["switchAffinity"] : [] }], 320));
    const last = frames.at(-1)!.state;
    assert.equal(last.features?.affinity, red ? "red" : "blue");
    // tick 250 の赤い弾は赤の自機だけが吸収する。直後の tick 254 には中央の drone 本体に衝突する。
    assert.equal(frames[250]!.state.player.lives, red ? 3 : 2);
    assert.equal(last.player.lives, 2);
    assert.equal(frames.flatMap((frame) => frame.events).find((event) => event.type === "playerHit")?.sourceEntityKind,
      red ? "enemy" : "enemyBullet");
    assert.equal(frames.some((frame) => frame.events.some((event) => event.type === "bulletsAbsorbed")), red);
    assert.equal(last.score, 0);
  }
});

test("retains input during hit stop, resuming without catch-up and matching the same ticks without effects", async () => {
  const adapter = new KeyboardInputAdapter();
  const session = await startSampleTitleStage(start.seed);
  const loop = new StageLoop(session, adapter, { recordInputs: true });
  const impact = new ImpactFeedback();
  const advance = (ms: number) => {
    const step = loop.advance(impact.advance(ms, "playing"));
    assert.ok(step.ok);
    impact.observe("playing", step.events, { x: 192, y: 400 });
    return step.ticks;
  };
  const tap = (code: string) => {
    for (const type of ["keydown", "keyup"]) {
      adapter.handleKeyEvent({ code, type, repeat: false, metaKey: false });
    }
  };
  tap("KeyX");
  assert.equal(advance(17), 1);
  tap("KeyC");
  assert.equal(advance(30), 0);
  assert.equal(advance(20), 0);
  assert.equal(advance(17), 1);
  assert.equal(loop.droppedTicksTotal, 0);
  const inputs = expandInputScript([{ fromTick: 0 }], 2).map((frame, index) => {
    const actions = index === 0 ? ["bomb"] as const : ["switchAffinity"] as const;
    return { ...frame, pressed: actions, released: actions };
  });
  assert.deepEqual(loop.recordedInputs, inputs);
  const plain = runHeadlessReplay(await loadSampleTitleGame(), start, inputs);
  assert.equal(serializedStateDigest(session), serializedStateDigest(plain.session));
});
