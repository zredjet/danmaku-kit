import type { BombDefinition } from "../../basic/content/types.ts";
import { defineFeature } from "../../basic/extension/feature-module.ts";
import type { DanmakuCoreFeature, FeatureStageBase } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import { asRecord, hasOnlyKeys, isNonNegativeSafeInteger } from "../../basic/shared/guards.ts";
import { loadBombContent } from "./content.ts";

type BombState = Readonly<{ count: number; lastUseTick: number | null }>;

function equipped({ definition, player }: FeatureStageBase): BombDefinition | undefined {
  return definition.content.features!.bombs!.find((bomb) => bomb.id === player.bomb!.definition);
}

/** 使用 tick を 1 tick 目として数える。被弾による無敵とは別の時計で進める。 */
function remaining(state: BombState, bomb: BombDefinition | undefined, tick: number): number {
  return bomb && state.lastUseTick !== null ? Math.max(0, bomb.invincibleTicks - (tick - state.lastUseTick)) : 0;
}

export const bombFeature: DanmakuCoreFeature = defineFeature<BombState, null>({
  feature: "bomb",
  stateVersion: 1,
  loadContent: loadBombContent,
  createInitialState: (context) => ({ count: equipped(context)?.inventory.initialBombs ?? 0, lastUseTick: null }),
  systems: {
    defense(state, context) {
      const bomb = equipped(context);
      if (!bomb) {
        return okResult(state);
      }
      if (!context.pressed.includes("bomb") || state.count < bomb.cost) {
        if (remaining(state, bomb, context.tick) > 0) {
          context.protectPlayer();
        }
        return okResult(state);
      }
      const count = state.count - bomb.cost;
      context.protectPlayer();
      context.useBomb({
        clearBullets: bomb.effects.some((effect) => effect.type === "clearBullets"),
        damage: bomb.effects.find((effect) => effect.type === "damageEnemies")?.damage ?? 0,
      });
      if (bomb.effects.some((effect) => effect.type === "emitEvent")) {
        context.emitEvent({ type: "bombUsed", tick: context.tick, bombId: bomb.id, bombCount: count });
      }
      return okResult({ count, lastUseTick: context.tick });
    },
    scoring(state, context) {
      if (context.clearedBulletCount) {
        const clear = equipped(context)!.effects.find((effect) => effect.type === "clearBullets")!;
        const delta = context.clearedBulletCount * clear.scorePerBullet;
        if (delta > 0) {
          const total = context.addScore(delta);
          context.emitEvent({ type: "scoreChanged", reason: "bombClear", tick: context.tick, delta, total });
        }
      }
      return okResult(state);
    },
  },
  serializeState: (state) => ({ count: state.count, lastUseTick: state.lastUseTick }),
  hashState: (state) => ({ count: state.count, lastUseTick: state.lastUseTick }),
  restoreState(payload, context) {
    const record = asRecord(payload);
    if (!record || !hasOnlyKeys(record, ["count", "lastUseTick"]) || !isNonNegativeSafeInteger(record.count)) {
      return coreError("state.invalidShape", "bomb state must contain a non-negative count and lastUseTick");
    }
    const { count, lastUseTick } = record;
    const bomb = equipped(context);
    const uses = ((bomb?.inventory.initialBombs ?? 0) - count) / (bomb?.cost ?? 1);
    if (!isNonNegativeSafeInteger(uses) || (lastUseTick !== null && !isNonNegativeSafeInteger(lastUseTick))
      || (uses === 0 ? lastUseTick !== null
      : lastUseTick === null || lastUseTick >= context.expectedTick || uses > lastUseTick + 1)) {
      return coreError("state.invalidShape", "bomb count and lastUseTick are inconsistent with the inventory or elapsed ticks");
    }
    if (lastUseTick !== null && bomb) {
      const player = context.activeEntities.find((entity) => entity.kind === "player")!;
      const sinceHit = context.player.life.invincibleTicksAfterHit - player.invincibleTicksRemaining;
      const hitTick = context.expectedTick - 1 - sinceHit;
      if (player.invincibleTicksRemaining > 0 && hitTick >= lastUseTick && hitTick - lastUseTick < bomb.invincibleTicks) {
        return coreError("state.invalidShape", "player hit during bomb protection");
      }
      if (bomb.effects.some((effect) => effect.type === "clearBullets")) {
        const immune = new Set(context.definition.content.bullets.filter((bullet) => bullet.clearOnBomb === false).map((bullet) => bullet.id));
        if (context.activeEntities.some((entity) => entity.kind === "enemyBullet"
          && context.expectedTick - entity.ageTicks <= lastUseTick && !immune.has(entity.definitionId))) {
          return coreError("state.invalidShape", "a cleared enemy bullet cannot survive the bomb tick");
        }
      }
    }
    return okResult({ count, lastUseTick });
  },
  defenseHistory(state, context) {
    const bomb = equipped(context);
    return {
      bombUses: bomb ? (bomb.inventory.initialBombs - state.count) / bomb.cost : 0,
      lastBombTick: state.lastUseTick,
      protectedLastTick: remaining(state, bomb, context.expectedTick - 1) > 0,
    };
  },
  projectFrameState: (state, context) => ({
    bombCount: state.count,
    bombInvincibleTicksRemaining: remaining(state, equipped(context), context.tick + 1),
  }),
});
