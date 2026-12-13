import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { CoreResult, GameDefinition, InputFrame, ReplayPlayback, StartStageOptions } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";

// タイトル側の最小構成。サンプル、CLI、内部のテスト用 API は使わず公開 package だけで動かす。
function makeTitle(version: string): GameDefinition {
  return {
    schemaVersion: "1",
    enabledFeatures: [],
    defaultPlayerId: "player.kite",
    content: {
      version,
      assetKeys: { keys: ["kite", "bell", "spark"] },
      players: [{
        id: "player.kite", version: 1, asset: "kite",
        movement: { speed: 6, focusSpeed: 2 }, collision: { radius: 2 },
        life: { initialLives: 2, invincibleTicksAfterHit: 30 },
        shot: { definition: "playerShot.spark" },
      }],
      playerShots: [{
        id: "playerShot.spark", version: 1, asset: "spark", collision: { radius: 5 },
        damage: 1, fire: { intervalTicks: 4 },
        projectile: { velocity: { x: 0, y: -8 }, lifetimeTicks: 8 },
      }],
      stages: [{
        id: "stage.harbor", version: 1, difficulties: ["hard"],
        timeline: [{
          tick: 0,
          action: {
            type: "spawnEnemy", enemy: "enemy.bell", path: "path.still",
            pattern: "pattern.silent", position: { x: 192, y: 370 },
          },
        }],
      }],
      enemies: [{ id: "enemy.bell", version: 1, asset: "bell", collision: { radius: 10 }, hp: 1, score: 25 }],
      bullets: [],
      paths: [{ id: "path.still", version: 1 }],
      patterns: [{ id: "pattern.silent", version: 1 }],
    },
  };
}

function value<T>(result: CoreResult<T>): T {
  if (!result.ok) {
    assert.fail(JSON.stringify(result.errors));
  }
  assert.deepEqual(result.warnings, []);
  return result.value;
}

const start: StartStageOptions = { stageId: "stage.harbor", difficulty: "hard", seed: "east-wind" };

function idle(tick: number): InputFrame {
  return { tick, axes: { moveX: 0, moveY: 0 }, pressed: [], held: [], released: [] };
}

test("the public simulation settings match the starting position and movement bounds of a new title", () => {
  const core = createDanmakuCore();
  const { simulation } = core;
  assert.deepEqual(simulation, {
    ticksPerSecond: 60,
    playfield: { width: 384, height: 448 },
    playerStartPosition: { x: 192, y: 400 },
  });
  for (const object of [core, simulation, simulation.playfield, simulation.playerStartPosition]) {
    assert.ok(Object.isFrozen(object));
  }
  const session = value(value(core.load(makeTitle("kite@1"))).startStage(start));
  const first = value(session.tick(idle(0)));
  const player = first.state.entities.find((entity) => entity.kind === "player");
  assert.deepEqual(player?.position, simulation.playerStartPosition);
  assert.equal(player?.definitionId, "player.kite");
  let frame = first;
  for (let tick = 1; tick <= simulation.ticksPerSecond; tick++) {
    frame = value(session.tick({ ...idle(tick), axes: { moveX: 1, moveY: 1 } }));
  }
  assert.deepEqual(frame.state.entities.find((entity) => entity.kind === "player")?.position, {
    x: simulation.playfield.width, y: simulation.playfield.height,
  });
});

test("a host can load independent packs with overlapping ids, save, restore and replay through the package API", () => {
  const core = createDanmakuCore({ features: [grazeFeature] });
  const definition = makeTitle("kite@1");
  const game = value(core.load(definition));
  // 同じ ID を持つ別パックに差し替えても、先に読み込んだゲームの得点・機能・保存先は変わらない。
  definition.content.version = "bell@1";
  definition.content.enemies[0]!.score = 250;
  const other = value(core.load(definition));
  definition.enabledFeatures = ["graze"];
  definition.content.version = "bell@2";
  definition.content.players[0]!.graze = { radius: 12, oncePerBullet: true };
  const extended = value(core.load(definition));
  const inputs: InputFrame[] = [{ ...idle(0), pressed: ["shot"] }, idle(1)];
  const session = value(game.startStage(start));
  const first = value(session.tick(inputs[0]!));
  assert.equal(first.state.status, "playing");
  assert.equal(first.state.features, undefined);
  const saved = value(session.serialize());
  assert.equal(saved.contentVersion, "kite@1");
  assert.equal(saved.expectedTick, 1);
  const mismatch = other.restore(saved);
  assert.equal(!mismatch.ok && mismatch.errors[0]!.code, "state.contentMismatch");
  const resumed = value(game.restore(JSON.parse(JSON.stringify(saved))));
  const last = value(session.tick(inputs[saved.expectedTick]!));
  assert.deepEqual(value(resumed.tick(inputs[saved.expectedTick]!)), last);
  assert.equal(last.state.status, "stageCleared");
  assert.equal(last.state.score, 25);
  const ended = resumed.tick(idle(2));
  assert.equal(!ended.ok && ended.errors[0]!.code, "stageSession.ended");

  const { coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures } = saved;
  const recording: ReplayPlayback = {
    metadata: { coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures, seed: start.seed },
    inputs,
  };
  const replay = value(game.createReplayPlayback(recording));
  assert.deepEqual(value(replay.tick()), { ...first, replayFinished: false });
  const restoredReplay = value(game.restoreReplayPlayback(recording, value(replay.serialize())));
  assert.deepEqual(value(restoredReplay.tick()), { ...last, replayFinished: true });
  const otherSession = value(extended.startStage(start));
  assert.equal(value(otherSession.tick(inputs[0]!)).state.features?.grazeCount, 0);
  assert.equal(value(otherSession.tick(inputs[1]!)).state.score, 250);
});
