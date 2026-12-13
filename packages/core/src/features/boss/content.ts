import type { BossDefinition, GameDefinition, StageDefinition } from "../../basic/content/types.ts";
import {
  validateAllowedKeys,
  validateContentItem,
  validateNamespacedReference,
  validateNonEmptyString,
  validateNonNegativeInteger,
  validateNumberAtMost,
  validateObjectArray,
  validateObjectFields,
} from "../../basic/extension/content-validation.ts";
import type { CoreError, CoreResult } from "../../basic/result.ts";
import { errorResult, okResult } from "../../basic/result.ts";

export type Encounter = Readonly<{
  boss: BossDefinition;
  spawnIndex: number;
  spawnTick: number;
  maxHp: number;
  score: number;
}>;
export type BossContent = ReadonlyMap<string, Encounter>;

/** 同じ敵の定義を別の面で通常敵として使えるよう、stage ごとに対象の spawn を解決する。 */
export function loadBossContent({ content }: GameDefinition): CoreResult<BossContent> {
  const encounters = new Map<string, Encounter>();
  const enemies = new Map(content.enemies.map((enemy) => [enemy.id as string, enemy]));
  const patterns = new Map(content.patterns.map((pattern) => [pattern.id as string, pattern]));
  const errors: CoreError[] = [];
  content.stages.forEach((stage, index) => {
    if (stage.boss === undefined) return;
    validateContentItem(`content.stages[${index}]`, "stage", stage, errors, () => {
      const boss = validateObjectFields("stage.boss", stage.boss, ["enemy", "warningTicks", "phases"], errors);
      if (!boss) return;
      validateNonNegativeInteger("stage.boss.warningTicks", boss.warningTicks, errors);
      validateNonEmptyString("stage.boss.enemy", boss.enemy, errors);
      if (typeof boss.enemy !== "string" || !validateNamespacedReference("stage.boss.enemy", "enemy", boss.enemy, errors)) return;
      const enemy = enemies.get(boss.enemy);
      if (!enemy) {
        errors.push({ code: "enemy.notFound", message: `Enemy not found: ${boss.enemy}`, schemaPath: "stage.boss.enemy", targetId: boss.enemy });
        return;
      }
      const spawnIndex = uniqueSpawn(stage, enemy.id, errors);
      if (spawnIndex < 0) return;
      const spawn = stage.timeline[spawnIndex]!;
      validateNumberAtMost("stage.boss.warningTicks", boss.warningTicks, spawn.tick, "boss spawn tick", errors);
      const encounter = { boss: stage.boss!, spawnIndex, spawnTick: spawn.tick, maxHp: enemy.hp, score: enemy.score };
      if (boss.phases !== undefined) {
        validatePhases(encounter, spawn.action.pattern, patterns, errors);
      }
      encounters.set(stage.id, encounter);
    });
  });
  return errors.length ? errorResult(errors) : okResult(encounters);
}

function uniqueSpawn(stage: StageDefinition, enemy: string, errors: CoreError[]): number {
  const index = stage.timeline.findIndex(({ action }) => action.enemy === enemy);
  if (index < 0 || stage.timeline.findLastIndex(({ action }) => action.enemy === enemy) !== index) {
    errors.push({ code: "definition.invalidConstraint", message: "stage.boss.enemy must occur exactly once in this stage's timeline" });
    return -1;
  }
  return index;
}

function validatePhases(
  { boss, maxHp }: Encounter,
  initialPattern: string,
  patterns: ReadonlyMap<string, GameDefinition["content"]["patterns"][number]>,
  errors: CoreError[],
): void {
  const { items, sourceLength } = validateObjectArray("stage.boss.phases", boss.phases, errors);
  if (!Array.isArray(boss.phases)) return;
  // 1 形態につき、切替時刻と形態番号を履歴に最大 1 件保存する。
  if (sourceLength < 1 || sourceLength > 64) {
    errors.push({ code: "definition.invalidConstraint", message: "stage.boss.phases must contain 1 to 64 phases" });
    return;
  }
  const ids = new Set<string>();
  let upper = maxHp;
  for (const { record, index } of items) {
    const path = `stage.boss.phases[${index}]`;
    validateAllowedKeys(path, record, ["id", "hpTo", "pattern"], errors);
    const { id, hpTo, pattern } = record;
    if (typeof id !== "string" || !id.trim() || !id.isWellFormed()) {
      errors.push({ code: "definition.invalidShape", message: `${path}.id must be a non-empty string` });
    } else if (ids.has(id)) {
      errors.push({ code: "definition.invalidConstraint", message: `${path}.id must be unique within the boss` });
    } else {
      ids.add(id);
    }
    if (typeof hpTo !== "number" || !Number.isFinite(hpTo) || hpTo < 0) {
      errors.push({ code: "definition.invalidShape", message: `${path}.hpTo must be a non-negative finite number` });
    } else {
      if (hpTo >= upper || (index === sourceLength - 1) !== (hpTo === 0)) {
        errors.push({ code: "definition.invalidConstraint", message: `${path}.hpTo must decrease strictly from boss HP to zero` });
      } else {
        upper = hpTo;
      }
    }
    validateNonEmptyString(`${path}.pattern`, pattern, errors);
    if (typeof pattern !== "string" || !validateNamespacedReference(`${path}.pattern`, "pattern", pattern, errors)) continue;
    const selected = patterns.get(pattern);
    if (!selected) {
      errors.push({ code: "pattern.notFound", message: `Pattern not found: ${pattern}`, schemaPath: `${path}.pattern`, targetId: pattern });
    } else if (!selected.steps || (index === 0 && pattern !== initialPattern)) {
      errors.push({
        code: "definition.invalidConstraint",
        message: `${path}.pattern must use steps and the first phase must match the spawn pattern`,
      });
    }
  }
}
