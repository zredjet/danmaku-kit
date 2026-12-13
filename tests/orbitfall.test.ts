import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { CoreResult, GameFrame, InputFrame, SerializedGameState, StageId } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { createOrbitfallPilot } from "./fixtures/orbitfall-inputs.ts";

const stages = [
  { stageId: "stage.01_orbit", boss: "enemy.warden", arrival: 1440, ticks: 2009, score: 11640 },
  { stageId: "stage.02_reentry", boss: "enemy.seraph", arrival: 1560, ticks: 2707, score: 16480 },
  { stageId: "stage.03_core", boss: "enemy.citadel", arrival: 1680, ticks: 2451, score: 26900 },
] as const;

function read<T>(result: CoreResult<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 0);
  return result.value;
}

const pack = await loadValidatedGameDefinition({
  gameDefinitionPath: fileURLToPath(new URL("../apps/orbitfall/config/game-definition.yaml", import.meta.url)),
  contentRoot: fileURLToPath(new URL("../apps/orbitfall/content", import.meta.url)),
});
assert.ok(pack.ok, JSON.stringify(pack.runResult.output));
assert.deepEqual(pack.runResult.output.diagnostics, []);
const definition = pack.definition;
const core = createDanmakuCore({ features: [bombFeature, grazeFeature, bossFeature] });
const game = read(core.load(definition));
const seed = "orbitfall-acceptance";

function start(stageId: StageId) {
  return read(game.startStage({ stageId, difficulty: "normal", seed }));
}

function idle(tick: number): InputFrame {
  return { tick, axes: { moveX: 0, moveY: 0 }, held: [], pressed: [], released: [] };
}

test("ORBITFALL has three independently playable missions with distinct bosses that cannot leave the arena", () => {
  assert.deepEqual(definition.enabledFeatures, ["bomb", "graze", "boss"]);
  const { content } = definition;
  assert.deepEqual(content.stages.map(({ id }) => id), stages.map(({ stageId }) => stageId));
  for (const [index, stage] of content.stages.entries()) {
    const { boss, arrival } = stages[index]!;
    assert.deepEqual(stage.boss, { enemy: boss, warningTicks: 120 });
    const encounters = stage.timeline.filter(({ action }) => stages.some((item) => item.boss === action.enemy));
    assert.deepEqual(encounters, [stage.timeline.at(-1)]);
    const { tick, action } = encounters[0]!;
    assert.equal(tick, arrival);
    assert.equal(action.enemy, boss);
    assert.equal(action.path, boss.replace("enemy.", "path."));
    assert.equal(action.pattern, boss.replace("enemy.", "pattern."));
    // Core は全区間が終わった時点で場外にいる敵を退場させる。ボスは最後に画面内に留まる。
    const path = content.paths.find(({ id }) => id === action.path);
    assert.ok(path?.segments?.length);
    const end = { ...action.position };
    for (const { velocity, duration, offset } of path.segments) {
      if (offset) assert.equal(duration % offset.periodTicks, 0);
      end.x += velocity.x * duration;
      end.y += velocity.y * duration;
    }
    assert.ok(end.x > 0 && end.x < core.simulation.playfield.width);
    assert.ok(end.y > 0 && end.y < core.simulation.playfield.height);
    const steps = content.patterns.find(({ id }) => id === action.pattern)?.steps;
    assert.deepEqual(steps?.at(-1), { loop: 1 });
  }
});

function verifyReplay(snapshot: SerializedGameState, finalFrame: GameFrame, inputs: readonly InputFrame[]) {
  const { coreVersion, schemaVersion, contentVersion, inputFormatVersion, enabledFeatures, stageId, difficulty, playerId } = snapshot;
  const replay = read(game.createReplayPlayback({
    metadata: { coreVersion, schemaVersion, contentVersion, inputFormatVersion, enabledFeatures, stageId, difficulty, playerId, seed },
    inputs,
  }));
  for (let tick = 0; tick < inputs.length; tick++) {
    const frame = read(replay.tick());
    assert.equal(frame.replayFinished, tick === finalFrame.tick);
    if (frame.replayFinished) assert.deepEqual(frame, { ...finalFrame, replayFinished: true });
  }
  assert.deepEqual(read(replay.serialize()), { ...snapshot, replayCursor: inputs.length });
}

for (const { stageId, boss, arrival, ticks, score } of stages) {
  test(`ORBITFALL / ${stageId} starts fresh and standing still costs all lives`, () => {
    const session = start(stageId);
    const hits: number[] = [];
    for (let tick = 0; tick < arrival; tick++) {
      const frame = read(session.tick(idle(tick)));
      if (tick === 0) {
        assert.equal(frame.state.score, 0);
        assert.equal(frame.state.player.lives, 3);
        assert.equal(frame.state.features?.bombCount, 2);
        assert.equal(frame.state.features?.grazeCount, 0);
      }
      if (frame.events.some(({ type }) => type === "playerHit")) hits.push(frame.state.player.lives);
      if (frame.state.status === "gameOver") {
        assert.ok(frame.events.some(({ type }) => type === "gameOver"));
        assert.deepEqual(hits, [2, 1, 0]);
        return;
      }
    }
    assert.fail("The approach must put a stationary player in danger");
  });

  test(`ORBITFALL / ${stageId} survives the barrage, defeats ${boss}, restores and replays the clear`, () => {
    const session = start(stageId);
    const inputs: InputFrame[] = [];
    let frame: GameFrame | undefined;
    const pilot = createOrbitfallPilot(definition);
    let checkpoint: SerializedGameState | undefined;
    let peakBullets = 0;
    const colors = new Set<string>();
    const { ticksPerSecond } = core.simulation;
    for (let tick = 0; tick < 60 * ticksPerSecond; tick++) {
      const input = pilot(tick, frame);
      inputs.push(input);
      frame = read(session.tick(input));
      if (tick === arrival) {
        assert.ok(frame.events.some((event) => event.type === "entitySpawned" && event.definitionId === boss));
      }
      if (tick >= arrival) {
        const bullets = frame.state.entities.filter(({ kind }) => kind === "enemyBullet");
        peakBullets = Math.max(peakBullets, bullets.length);
        for (const bullet of bullets) colors.add(bullet.definitionId);
        if (frame.state.status === "playing") {
          assert.ok(frame.state.entities.some(({ definitionId }) => definitionId === boss));
        }
      }
      if (tick === arrival + 180) checkpoint = read(session.serialize());
      if (frame.state.status !== "playing") break;
    }
    assert.ok(frame && checkpoint);
    assert.equal(inputs.length, ticks);
    assert.equal(frame.state.score, score);
    assert.equal(frame.state.status, "stageCleared");
    assert.ok(frame.tick >= 30 * ticksPerSecond);
    assert.equal(frame.state.player.lives, 3);
    assert.ok(frame.state.features!.grazeCount! > 0);
    assert.equal(frame.state.features?.bombCount, 2);
    assert.ok(frame.events.some((event) => event.type === "scoreChanged" && event.reason === "enemyDefeated" && event.enemyId === boss));
    assert.ok(frame.events.some((event) => event.type === "stageCleared"));
    assert.deepEqual(colors, new Set(["bullet.ion", "bullet.rose", "bullet.sun"]));
    assert.ok(peakBullets >= 120);

    // ボス戦の途中から、ボムを使う分岐と元の入力での再開を別々に確認する。
    const defense = read(game.restore(checkpoint));
    const pulse = read(defense.tick({ ...idle(checkpoint.expectedTick), pressed: ["bomb"] }));
    const savedBoss = read(defense.serialize()).state.runtimeEntities.find((e) => e.definitionId === boss);
    const visibleBoss = pulse.state.entities.find((e) => e.definitionId === boss);
    assert.ok(savedBoss?.kind === "enemy" && visibleBoss?.kind === "enemy");
    assert.equal(visibleBoss.hp, savedBoss.hp);
    assert.ok(pulse.events.some(({ type }) => type === "bulletsCleared"));
    assert.equal(pulse.state.features?.bombCount, 1);
    assert.equal(pulse.state.status, "playing");
    const resumed = read(game.restore(JSON.parse(JSON.stringify(checkpoint))));
    for (const input of inputs.slice(checkpoint.expectedTick)) read(resumed.tick(input));
    const final = read(session.serialize());
    assert.deepEqual(read(resumed.serialize()), final);
    verifyReplay(final, frame, inputs);
  });
}
