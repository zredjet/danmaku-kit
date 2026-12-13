import type { RankRule } from "../../basic/content/types.ts";
import { defineFeature } from "../../basic/extension/feature-module.ts";
import type { DanmakuCoreFeature, FeatureAllocationContext, FeatureStageBase } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import type { CoreResult } from "../../basic/result.ts";
import type { SerializedJsonValue } from "../../basic/serialization/types.ts";
import { asRecord, hasOnlyKeys, isPositiveSafeInteger } from "../../basic/shared/guards.ts";
import { loadRankContent } from "./content.ts";

/** timeline の順に記録する。撃破後も飛んでいる弾の速度と採番を restore で照合するため、削除しない。 */
type RankState = Readonly<{ value: number; enemyIds: readonly number[]; spawnRanks: readonly number[] }>;

function selectedRule({ definition }: FeatureStageBase): RankRule {
  return definition.content.features!.rankRules!.find((rule) => rule.id === definition.defaultRankRuleId)!;
}

function modifiers(rule: RankRule, rank: number) {
  return { speed: rule.appliesTo.bulletSpeed ? rank : 1, frequency: rule.appliesTo.fireInterval ? rank : 1 };
}

function rankAtSpawn(state: RankState, id: number): number {
  let low = 0;
  let high = state.enemyIds.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (state.enemyIds[middle]! < id) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  // この tick の新規出現分は scoring の直後に記録する。
  return state.enemyIds[low] === id ? state.spawnRanks[low]! : state.value;
}

function parseRank(payload: SerializedJsonValue, context: FeatureAllocationContext<null>): CoreResult<RankState> {
  const record = asRecord(payload);
  const rule = selectedRule(context);
  const inBounds = (value: unknown): value is number => typeof value === "number" && value >= rule.min && value <= rule.max;
  if (!record || !hasOnlyKeys(record, ["value", "enemyIds", "spawnRanks"]) || !inBounds(record.value)
    || !Array.isArray(record.enemyIds) || !Array.isArray(record.spawnRanks)) {
    return coreError("state.invalidShape", "invalid rank state or value outside the configured range");
  }
  const { value, enemyIds, spawnRanks } = record;
  const steps = context.stage.timeline.filter((step) => step.tick < context.expectedTick);
  if (enemyIds.length !== steps.length || spawnRanks.length !== steps.length) {
    return coreError("state.invalidShape", "rank history must match the processed timeline");
  }
  let previous = 1;
  for (const [i, step] of steps.entries()) {
    const id = enemyIds[i];
    const rank = spawnRanks[i];
    if (!isPositiveSafeInteger(id) || id <= previous || !inBounds(rank)
      || (step.tick === 0 && (id !== i + 2 || rank !== rule.initial))
      || (step.tick === steps[i - 1]?.tick && (id !== previous + 1 || rank !== spawnRanks[i - 1]))) {
      return coreError("state.invalidShape", "unreachable enemy id or rank at spawn");
    }
    previous = id;
  }
  return okResult({ value, enemyIds, spawnRanks });
}

export const rankFeature: DanmakuCoreFeature = defineFeature<RankState, null>({
  feature: "rank",
  stateVersion: 1,
  loadContent: loadRankContent,
  createInitialState: (context) => ({ value: selectedRule(context).initial, enemyIds: [], spawnRanks: [] }),
  systems: {
    afterScoring(state, context) {
      const { spawnedEnemyIds, scoreGain, playerHit, bombUsed } = context;
      if (!spawnedEnemyIds.length && !scoreGain && !playerHit && !bombUsed) {
        return okResult(state);
      }
      const rule = selectedRule(context);
      const delta = scoreGain * rule.modifiers.scoreGain
        + (playerHit ? rule.modifiers.playerDeath : 0)
        + (bombUsed ? rule.modifiers.bombUse ?? 0 : 0);
      const value = Math.min(rule.max, Math.max(rule.min, state.value + delta));
      if (value !== state.value) {
        context.emitEvent({ type: "rankChanged", tick: context.tick, rank: value });
      }
      return okResult({
        value,
        enemyIds: [...state.enemyIds, ...spawnedEnemyIds],
        spawnRanks: [...state.spawnRanks, ...spawnedEnemyIds.map(() => state.value)],
      });
    },
  },
  patternModifiers: (state, context, id) => modifiers(selectedRule(context), rankAtSpawn(state, id)),
  restoreModifiers(payload, context) {
    const parsed = parseRank(payload, context);
    if (!parsed.ok) {
      return parsed;
    }
    const rule = selectedRule(context);
    const { enemyIds, spawnRanks } = parsed.value;
    return okResult(enemyIds.map((enemyId, i) => ({ enemyId, ...modifiers(rule, spawnRanks[i]!) })));
  },
  serializeState: (state) => ({ value: state.value, enemyIds: state.enemyIds, spawnRanks: state.spawnRanks }),
  hashState: (state) => ({ value: state.value, enemyIds: state.enemyIds, spawnRanks: state.spawnRanks }),
  restoreState(payload, context) {
    const parsed = parseRank(payload, context);
    if (!parsed.ok) {
      return parsed;
    }
    const { enemyIds, spawnRanks, value } = parsed.value;
    // 履歴から採番 tick が判明した撃破済みの敵も許す。自機や弾に割り当てた ID は敵には使えない。
    const nonEnemies = new Set(context.activeEntities.filter((entity) => entity.kind !== "enemy").map((entity) => entity.id));
    for (const [index, id] of enemyIds.entries()) {
      const tick = context.entityAllocationTicks.get(id);
      if (id >= context.nextEntityId || nonEnemies.has(id) || (tick !== undefined && tick !== context.stage.timeline[index]!.tick)) {
        return coreError("state.invalidShape", "rank history contains an inconsistent entity allocation");
      }
    }
    // 入力履歴は snapshot にない。変化要因が一方向なら最終値も一意に決まる。
    const rule = selectedRule(context);
    const lives = context.activeEntities.find((entity) => entity.kind === "player")!.lives;
    const changes = [
      (context.score ?? 0) * rule.modifiers.scoreGain,
      (context.player.life.initialLives - lives) * rule.modifiers.playerDeath,
      (context.bombUses ?? 0) * (rule.modifiers.bombUse ?? 0),
    ];
    // ほかの要因がなく、ボムが 1 回以下なら変化した tick が確定する。使用 tick の新規出現分は更新前。
    if (changes[0] === 0 && changes[1] === 0 && (context.bombUses ?? 0) <= 1) {
      const lastUse = context.lastBombTick;
      const updated = Math.min(rule.max, Math.max(rule.min, rule.initial + changes[2]!));
      if (value !== updated || spawnRanks.some((rank, i) =>
        rank !== (lastUse != null && context.stage.timeline[i]!.tick > lastUse ? updated : rule.initial))) {
        return coreError("state.invalidShape", "rank history does not match the known bomb tick");
      }
    }
    const positive = changes.reduce((total, n) => total + Math.max(0, n), 0);
    const negative = changes.reduce((total, n) => total + Math.min(0, n), 0);
    const high = Math.min(rule.max, rule.initial + positive);
    const low = Math.max(rule.min, rule.initial + negative);
    const tolerance = Math.min(0.000001, Number.EPSILON * rule.max * context.expectedTick * 4);
    if (value < Math.max(rule.min, high + negative) - tolerance || value > Math.min(rule.max, low + positive) + tolerance
      || spawnRanks.some((rank) => rank < low - tolerance || rank > high + tolerance)) {
      return coreError("state.invalidShape", "rank is inconsistent with score, lives and bomb usage");
    }
    return parsed;
  },
  projectFrameState: (state) => ({ rank: state.value }),
});
