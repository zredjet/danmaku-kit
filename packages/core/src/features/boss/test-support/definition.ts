import assert from "node:assert/strict";

import { createDanmakuCore, type GameDefinition, type PatternDefinition } from "@danmaku-kit/core";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { rankFeature } from "@danmaku-kit/core/features/rank";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { createMinimumDefinition } from "../../../../../../tests/fixtures/minimum-game-definition.ts";

export const core = createDanmakuCore({ features: [rankFeature, bossFeature, pickupFeature, bombFeature] });

/** 自機の正面を横切る。発射間隔 3 tick の自機弾が tick 0、3、6 で命中する。 */
export function createBossDefinition(spawnTick = 0): GameDefinition {
  const definition = createMinimumDefinition();
  const { enemies, paths, stages } = definition.content;
  enemies[0]!.hp = 15;
  paths[0]!.segments = [{ type: "velocity", duration: 20, velocity: { x: 0.5, y: 0 } }];
  stages[0]!.timeline = [{
    tick: spawnTick,
    action: { ...stages[0]!.timeline[0]!.action, position: { x: 192, y: 378 }, pattern: "pattern.east" },
  }];
  stages[0]!.boss = {
    enemy: "enemy.scout",
    warningTicks: Math.min(2, spawnTick),
    phases: [
      { id: "opening", hpTo: 10, pattern: "pattern.east" },
      { id: "middle", hpTo: 5, pattern: "pattern.north" },
      { id: "final", hpTo: 0, pattern: "pattern.west" },
    ],
  };
  const pattern = (id: PatternDefinition["id"], angleDeg: number): PatternDefinition => ({
    id, version: 1,
    steps: [{ fire: { bullet: "bullet.red_small", angleDeg, speed: 1 } }, { wait: 1 }, { loop: 0 }],
  });
  definition.content.patterns = [pattern("pattern.east", 0), pattern("pattern.north", 270), pattern("pattern.west", 180)];
  definition.enabledFeatures = ["boss"];
  return definition;
}

export function loadBossGame(definition = createBossDefinition()) {
  const loaded = core.load(definition);
  assert.ok(loaded.ok, JSON.stringify(loaded.ok ? null : loaded.errors));
  return loaded.value;
}
