import type { GameDefinition } from "../../basic/content/types.ts";
import {
  resolveDefaultRule,
  validateAllowedKeys,
  validateFeatureCollection,
  validateFiniteNumberWithinAbs,
  validateNumberAtMost,
  validateObjectFields,
} from "../../basic/extension/content-validation.ts";
import { errorResult, okResult } from "../../basic/result.ts";
import type { CoreError, CoreResult } from "../../basic/result.ts";

/** 選択する rank rule と、各 rule が要求する機能を検証する（design 9.10）。 */
export function loadRankContent(definition: GameDefinition): CoreResult<null> {
  const errors: CoreError[] = [];
  const rules = definition.content.features?.rankRules;
  const bombEnabled = definition.enabledFeatures.includes("bomb");
  validateFeatureCollection("rankRules", "rank", rules, errors, (rule, errors) => validateRank(rule, bombEnabled, errors));
  if (rules && errors.length === 0) {
    resolveDefaultRule("rank", definition.defaultRankRuleId, rules, errors);
  }
  return errors.length > 0 ? errorResult(errors) : okResult(null);
}

function validateRank(rule: Record<string, unknown>, bombEnabled: boolean, errors: CoreError[]): void {
  validateAllowedKeys("rank", rule, ["id", "version", "enabled", "initial", "min", "max", "modifiers", "appliesTo"], errors);
  if (rule.enabled !== true) {
    errors.push({ code: "definition.invalidShape", message: "rank.enabled must be true" });
  }
  for (const field of ["min", "initial", "max"] as const) {
    const value = rule[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0.1 || value > 10) {
      errors.push({ code: "definition.invalidShape", message: `rank.${field} must be between 0.1 and 10` });
    }
  }
  validateNumberAtMost("rank.min", rule.min, rule.initial, "rank.initial", errors);
  validateNumberAtMost("rank.initial", rule.initial, rule.max, "rank.max", errors);

  const modifiers = validateObjectFields("rank.modifiers", rule.modifiers, ["scoreGain", "playerDeath", "bombUse"], errors);
  if (modifiers) {
    // score との積も有限に保つ。各 modifier で増減の向きは content が決める。
    for (const key of ["scoreGain", "playerDeath", "bombUse"] as const) {
      if (key === "bombUse") {
        if (modifiers.bombUse === undefined) {
          continue;
        }
        if (!bombEnabled) {
          errors.push({
            code: "feature.disabled", message: "rank.modifiers.bombUse requires the bomb feature in enabledFeatures",
            schemaPath: "rank.modifiers.bombUse", targetId: "bomb",
          });
          continue;
        }
      }
      validateFiniteNumberWithinAbs(`rank.modifiers.${key}`, modifiers[key], Number.MAX_SAFE_INTEGER, errors);
    }
  }
  const applies = validateObjectFields("rank.appliesTo", rule.appliesTo, ["enemyHp", "bulletSpeed", "fireInterval"], errors);
  if (applies) {
    if (applies.enemyHp !== false) {
      errors.push({ code: "definition.invalidShape", message: "rank.appliesTo.enemyHp must be false" });
    }
    for (const field of ["bulletSpeed", "fireInterval"] as const) {
      if (typeof applies[field] !== "boolean") {
        errors.push({ code: "definition.invalidShape", message: `rank.appliesTo.${field} must be a boolean` });
      }
    }
  }
}
