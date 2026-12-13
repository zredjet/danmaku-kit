import type { GameDefinition } from "../../basic/content/types.ts";
import {
  resolveDefaultRule,
  validateAllowedKeys,
  validateContentItem,
  validateFeatureCollection,
  validateObjectFields,
  validatePositiveInteger,
} from "../../basic/extension/content-validation.ts";
import { errorResult, okResult } from "../../basic/result.ts";
import type { CoreError, CoreResult } from "../../basic/result.ts";

/** 自機の切替順と、敵・弾が参照する属性を、選択された規則で確かめる（design 9.11）。 */
export function loadAffinityContent(definition: GameDefinition): CoreResult<null> {
  const errors: CoreError[] = [];
  const rules = definition.content.features?.affinities;
  validateFeatureCollection("affinities", "affinity", rules, errors, validateAffinity);
  if (!rules || errors.length > 0) {
    return errorResult(errors);
  }
  const selected = resolveDefaultRule("affinity", definition.defaultAffinityRulesId, rules, errors);
  if (!selected) {
    return errorResult(errors);
  }
  const allowed = new Set(selected.values);
  definition.content.players.forEach((player, index) => {
    validateContentItem(`content.players[${index}]`, "player", player, errors, () => {
      const available = player.availableAffinities;
      if (validatePair("player.availableAffinities", available, errors)) {
        available.forEach((value, i) => {
          if (!allowed.has(value)) {
            errors.push({ code: "definition.invalidConstraint", message: `player.availableAffinities[${i}] must be a selected affinity` });
          }
        });
      }
      if (typeof player.initialAffinity !== "string" || !allowed.has(player.initialAffinity)) {
        errors.push({ code: "definition.invalidShape", message: "player.initialAffinity must be a selected affinity" });
      } else if (Array.isArray(available) && !available.includes(player.initialAffinity)) {
        errors.push({ code: "definition.invalidConstraint", message: "player.initialAffinity must be in player.availableAffinities" });
      }
    });
  });
  for (const collection of ["enemies", "bullets"] as const) {
    definition.content[collection].forEach(({ id, affinity }, index) => {
      if (affinity !== undefined && affinity !== "none" && !allowed.has(affinity)) {
        const schemaPath = `content.${collection}[${index}].affinity`;
        errors.push({
          code: "definition.invalidShape", message: `${schemaPath} must be none or a selected affinity`,
          schemaPath, referrerId: id,
        });
      }
    });
  }
  return errors.length > 0 ? errorResult(errors) : okResult(null);
}

function validatePair(path: string, values: unknown, errors: CoreError[]): values is readonly [string, string] {
  if (!Array.isArray(values) || values.length !== 2 || values[0] === values[1]) {
    errors.push({ code: "definition.invalidShape", message: `${path} must contain two distinct affinities` });
    return false;
  }
  const start = errors.length;
  values.forEach((value, index) => {
    if (typeof value !== "string" || !value.trim() || value === "none") {
      errors.push({ code: "definition.invalidShape", message: `${path}[${index}] must be a non-empty affinity other than none` });
    } else if (!isRestorableName(value)) {
      errors.push({ code: "definition.invalidShape", message: `${path}[${index}] must be valid UTF-8 of at most 8192 bytes` });
    }
  });
  return errors.length === start;
}

/** 属性名をそのまま保存するため、restore と hash が受け付ける 1 文字列の上限を load 時にも守る。 */
function isRestorableName(name: string): boolean {
  if (!name.isWellFormed()) {
    return false;
  }
  let bytes = 0;
  for (const character of name) {
    const code = character.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes <= 8192;
}

const INTERACTIONS = {
  same: { playerBulletVsEnemy: "normal", enemyBulletVsPlayer: "absorb" },
  opposite: { playerBulletVsEnemy: "damage_bonus", enemyBulletVsPlayer: "damage" },
} as const;

function validateAffinity(affinity: Record<string, unknown>, errors: CoreError[]): void {
  validateAllowedKeys("affinity", affinity, ["id", "version", "values", "rules"], errors);
  validatePair("affinity.values", affinity.values, errors);
  const rules = validateObjectFields("affinity.rules", affinity.rules, ["same", "opposite", "switch"], errors);
  if (!rules) {
    return;
  }
  for (const [relation, interactions] of Object.entries(INTERACTIONS)) {
    const path = `affinity.rules.${relation}`;
    const actual = validateObjectFields(path, rules[relation], Object.keys(interactions), errors);
    if (actual) {
      for (const [field, expected] of Object.entries(interactions)) {
        if (actual[field] !== expected) {
          errors.push({ code: "definition.invalidShape", message: `${path}.${field} must be ${expected}` });
        }
      }
    }
  }
  const switching = validateObjectFields("affinity.rules.switch", rules.switch, ["cooldownTicks", "keepsShotBuffer"], errors);
  if (switching) {
    validatePositiveInteger("affinity.rules.switch.cooldownTicks", switching.cooldownTicks, errors);
    if (switching.keepsShotBuffer !== true) {
      errors.push({ code: "definition.invalidShape", message: "affinity.rules.switch.keepsShotBuffer must be true" });
    }
  }
}
