import { defineFeature } from "../../basic/extension/feature-module.ts";
import type { DanmakuCoreFeature, FeatureStageBase } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import { asRecord, hasOnlyKeys, isNonNegativeSafeInteger } from "../../basic/shared/guards.ts";
import { loadAffinityContent } from "./content.ts";

type AffinityState = Readonly<{ affinity: string; lastSwitchTick: number | null }>;

function cooldown({ definition }: FeatureStageBase): number {
  return definition.content.features!.affinities!
    .find((rule) => rule.id === definition.defaultAffinityRulesId)!.rules.switch.cooldownTicks;
}

function remaining(state: AffinityState, context: FeatureStageBase, tick: number): number {
  return state.lastSwitchTick === null ? 0 : Math.max(0, cooldown(context) - (tick - state.lastSwitchTick));
}

export const affinityFeature: DanmakuCoreFeature = defineFeature<AffinityState, null>({
  feature: "affinity",
  stateVersion: 1,
  loadContent: loadAffinityContent,
  createInitialState: ({ player }) => ({ affinity: player.initialAffinity!, lastSwitchTick: null }),
  systems: {
    defense(state, context) {
      let next = state;
      if (context.pressed.includes("switchAffinity") && remaining(state, context, context.tick) === 0) {
        const available = context.player.availableAffinities!;
        const affinity = available[(available.indexOf(state.affinity) + 1) % available.length]!;
        next = { affinity, lastSwitchTick: context.tick };
        context.emitEvent({ type: "affinitySwitched", tick: context.tick, affinity });
      }
      // 発射済みの自機弾も命中時点の属性で判定し、発射間隔はリセットしない。
      context.setAffinity({
        absorbs: (value) => value === next.affinity,
        shotMultiplier: (value) => value !== "none" && value !== next.affinity ? 2 : 1,
      });
      return okResult(next);
    },
  },
  serializeState: (state) => ({ affinity: state.affinity, lastSwitchTick: state.lastSwitchTick }),
  hashState: (state) => ({ affinity: state.affinity, lastSwitchTick: state.lastSwitchTick }),
  restoreState(payload, context) {
    const record = asRecord(payload);
    if (!record || !hasOnlyKeys(record, ["affinity", "lastSwitchTick"]) || typeof record.affinity !== "string"
      || !context.player.availableAffinities!.includes(record.affinity)) {
      return coreError("state.invalidShape", "invalid player affinity");
    }
    const { affinity, lastSwitchTick } = record;
    const initial = affinity === context.player.initialAffinity;
    if ((lastSwitchTick !== null && !isNonNegativeSafeInteger(lastSwitchTick))
      || (lastSwitchTick === null ? !initial
      : lastSwitchTick >= context.expectedTick
        || (initial && lastSwitchTick < cooldown(context)))) {
      return coreError("state.invalidShape", "affinity switch is unreachable within the cooldown");
    }
    const player = context.activeEntities.find((entity) => entity.kind === "player")!;
    const matching = new Set(context.definition.content.bullets.filter((bullet) => bullet.affinity === affinity).map((bullet) => bullet.id));
    for (const bullet of context.activeEntities) {
      if (bullet.kind === "enemyBullet" && matching.has(bullet.definitionId)) {
        const dx = bullet.position.x - player.position.x;
        const dy = bullet.position.y - player.position.y;
        const radius = bullet.collisionRadius + player.collisionRadius;
        if (dx * dx + dy * dy <= radius * radius) {
          return coreError("state.invalidShape", "an absorbed enemy bullet cannot survive contact");
        }
      }
    }
    return okResult({ affinity, lastSwitchTick });
  },
  projectFrameState: (state, context) => ({
    affinity: state.affinity,
    affinityCooldownTicksRemaining: remaining(state, context, context.tick + 1),
  }),
});
