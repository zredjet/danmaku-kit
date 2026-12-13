import type { FeatureAllocationContext, FeatureRestoreContext, PatternHistory } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import type { CoreResult } from "../../basic/result.ts";
import type { SerializedJsonValue } from "../../basic/serialization/types.ts";
import { asRecord, hasOnlyKeys, isNonNegativeSafeInteger, isPositiveSafeInteger } from "../../basic/shared/guards.ts";
import type { BossContent } from "./content.ts";
import { currentPhase, pending, phaseForHp } from "./state.ts";
import type { BossState, Change } from "./state.ts";

/** 先に履歴の順序・範囲を検証して各形態の発射区間を決め、entity 検証後に HP と個体 ID を照合する。 */
function parseState(
  payload: SerializedJsonValue, { content, stage, expectedTick }: FeatureAllocationContext<BossContent>,
): CoreResult<BossState | null> {
  const encounter = content.get(stage.id);
  if (!encounter) return payload === null ? okResult(null) : coreError("state.invalidShape", "This stage has no boss");
  const raw = asRecord(payload);
  if (!raw || !hasOnlyKeys(raw, ["entityId", "status", "endTick", "changes"]) || !Array.isArray(raw.changes)) {
    return coreError("state.invalidShape", "Invalid boss state");
  }
  const { entityId, status, endTick } = raw;
  const { spawnTick, spawnIndex, boss } = encounter;
  if (expectedTick <= spawnTick) {
    return status === "pending" && entityId === null && endTick === null && raw.changes.length === 0
      ? okResult(pending) : coreError("state.invalidShape", "Boss has not appeared yet");
  }
  if (!isPositiveSafeInteger(entityId) || entityId < spawnIndex + 2 || (spawnTick === 0 && entityId !== spawnIndex + 2)
    || (status !== "active" && status !== "defeated" && status !== "escaped")) {
    return coreError("state.invalidShape", "Invalid spawned boss");
  }
  if ((status === "active") !== (endTick === null)
    || (endTick !== null && (!isNonNegativeSafeInteger(endTick) || endTick < spawnTick || endTick >= expectedTick))
    || (status === "escaped" && endTick !== expectedTick - 1)) {
    return coreError("state.invalidShape", "Invalid boss end tick");
  }
  const changes: Change[] = [];
  for (const item of raw.changes) {
    const change = asRecord(item);
    if (!change || !hasOnlyKeys(change, ["tick", "phase"]) || !isNonNegativeSafeInteger(change.tick)
      || change.tick < spawnTick || change.tick <= (changes.at(-1)?.tick ?? -1)
      || change.tick >= (endTick ?? expectedTick)
      || !isPositiveSafeInteger(change.phase) || change.phase <= (changes.at(-1)?.phase ?? 0)
      || !boss.phases?.[change.phase]) {
      return coreError("state.invalidShape", "Invalid boss phase history");
    }
    changes.push({ tick: change.tick, phase: change.phase });
  }
  return okResult({ entityId, status, endTick, changes });
}

export function restorePatternHistory(
  payload: SerializedJsonValue, context: FeatureAllocationContext<BossContent>,
): CoreResult<PatternHistory | null> {
  const parsed = parseState(payload, context);
  if (!parsed.ok) return parsed;
  const state = parsed.value;
  if (!state || state.entityId === null) return okResult(null);
  const { boss, spawnIndex } = context.content.get(context.stage.id)!;
  return okResult({
    spawnIndex, entityId: state.entityId, endTick: state.endTick, escaped: state.status === "escaped",
    changes: state.changes.map(({ tick, phase }) => ({ tick, pattern: boss.phases![phase]!.pattern })),
  });
}

export function restoreBoss(
  payload: SerializedJsonValue, context: FeatureRestoreContext<BossContent>,
): CoreResult<BossState | null> {
  const parsed = parseState(payload, context);
  if (!parsed.ok || !parsed.value || parsed.value.entityId === null) return parsed;
  const state = parsed.value;
  const id = state.entityId!;
  const encounter = context.content.get(context.stage.id)!;
  const { spawnTick, boss } = encounter;
  const enemy = context.activeEntities.find((item) => item.kind === "enemy" && item.definitionId === boss.enemy);
  if (id >= context.nextEntityId || context.entityAllocationTicks.get(id) !== spawnTick) {
    return coreError("state.invalidShape", "Boss id was not allocated on the scheduled tick");
  }
  // 一度も発射していない場合、形態の変化や撃破を起こせるのは登場後のボムだけ。
  const player = context.activeEntities.find((item) => item.kind === "player");
  if (player?.nextShotAllowedTick === 0) {
    const lastChange = state.changes.at(-1)?.tick;
    const lastDamage = state.status === "defeated" ? state.endTick! : lastChange
      ?? (enemy?.kind === "enemy" && enemy.hp < encounter.maxHp ? spawnTick : null);
    const minimumHits = state.changes.length + Number(state.status === "defeated");
    if (lastDamage !== null && ((context.lastBombTick ?? -1) < lastDamage || (context.bombUses ?? 0) < minimumHits)) {
      return coreError("state.invalidShape", "Boss damage requires a player shot or a bomb");
    }
  }
  if (state.status === "active") {
    if (enemy?.kind !== "enemy" || enemy.id !== id || currentPhase(state) !== phaseForHp(encounter, enemy.hp)) {
      return coreError("state.invalidShape", "Boss state must match the current enemy and HP");
    }
  } else if (enemy || context.activeEntities.some((item) => item.id === id)
    || (state.status === "defeated" && context.score! < encounter.score)) {
    return coreError("state.invalidShape", "Ended boss does not match the stage");
  }
  return parsed;
}
