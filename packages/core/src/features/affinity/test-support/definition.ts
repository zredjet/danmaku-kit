import type { AffinityRules, GameDefinition } from "@danmaku-kit/core";
import { createMinimumDefinition } from "../../../../../../tests/fixtures/minimum-game-definition.ts";

/** 初期属性は青。弾と敵は未指定なので中立。 */
export function createAffinityDefinition(): GameDefinition {
  const minimum = createMinimumDefinition();
  const rules: AffinityRules = {
    id: "affinity.colors", version: 1, values: ["blue", "red"],
    rules: {
      same: { playerBulletVsEnemy: "normal", enemyBulletVsPlayer: "absorb" },
      opposite: { playerBulletVsEnemy: "damage_bonus", enemyBulletVsPlayer: "damage" },
      switch: { cooldownTicks: 3, keepsShotBuffer: true },
    },
  };
  return {
    ...minimum, enabledFeatures: ["affinity"], defaultAffinityRulesId: rules.id,
    content: {
      ...minimum.content,
      players: [{ ...minimum.content.players[0]!, initialAffinity: "blue", availableAffinities: rules.values }],
      features: { affinities: [rules] },
    },
  };
}
