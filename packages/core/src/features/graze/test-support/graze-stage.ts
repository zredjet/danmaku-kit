import assert from "node:assert/strict";

import { createDanmakuCore } from "@danmaku-kit/core";
import type { GameDefinition, LoadedGame } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { createMinimumDefinition } from "../../../../../../tests/fixtures/minimum-game-definition.ts";

type GrazeOptions = Readonly<{
  oncePerBullet?: boolean;
  radius?: number;
  speedX?: number;
  speedY?: number;
}>;

/**
 * 自機 (192, 400) から x 方向に offsets だけ離れた位置に、tick 0 に 1 発ずつ出す。
 * 敵はその 40 px 上に固定する。自機の半径 3、敵弾の半径 4、既定の graze 半径 12 なので、
 * 移動後の距離が 7 以下で hit、7 より大きく 16 以下で graze になる。
 */
export function createGrazeStageDefinition(offsets: readonly number[], options: GrazeOptions = {}): GameDefinition {
  const definition = createMinimumDefinition();
  const { players, stages, patterns } = definition.content;
  return {
    ...definition,
    enabledFeatures: ["graze"],
    content: {
      ...definition.content,
      players: [{
        ...players[0]!,
        life: { initialLives: 3, invincibleTicksAfterHit: 2 },
        graze: { radius: options.radius ?? 12, oncePerBullet: options.oncePerBullet ?? true },
      }],
      stages: [{
        ...stages[0]!,
        timeline: offsets.map((offset) => ({
          tick: 0,
          action: { ...stages[0]!.timeline[0]!.action, position: { x: 192 + offset, y: 360 } },
        })),
      }],
      patterns: [{
        ...patterns[0]!,
        fireOnSpawn: {
          bullet: "bullet.red_small",
          offset: { x: 0, y: 40 },
          velocity: { x: options.speedX ?? 0, y: options.speedY ?? 0 },
        },
      }],
    },
  };
}

export function loadGrazeStage(offsets: readonly number[], options: GrazeOptions = {}): LoadedGame {
  const loaded = createDanmakuCore({ features: [grazeFeature] }).load(createGrazeStageDefinition(offsets, options));
  assert.ok(loaded.ok, JSON.stringify(loaded.ok ? null : loaded.errors));
  return loaded.value;
}
