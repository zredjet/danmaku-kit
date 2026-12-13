import type { FeatureContentRegistry } from "../content/types.ts";
import {
  validateAllowedKeys,
  validateNonEmptyString,
  validateObjectArray,
  validatePositiveInteger,
} from "../content/validation/fields.ts";
import { validateNamespacedReference, validateUniqueIds } from "../content/validation/references.ts";
import { validateContentItem } from "../content/validation/schema-path.ts";
import type { CoreError } from "../result.ts";
import { asRecord } from "../shared/guards.ts";

/**
 * optional feature の module が content の検証に使う basic の helper（design 20）。
 *
 * feature は basic の `content/validation/` を直接 import せず、この module を通して使う（`tests/module-graph.test.mjs`）。error の
 * message と schema path の規則は basic の content と同じにする。
 */
export {
  validateAllowedKeys,
  validateContentItem,
  validateNamespacedReference,
  validateNonEmptyString,
  validateObjectArray,
  validatePositiveInteger,
  validateUniqueIds,
};
export {
  validateFiniteNumberWithinAbs,
  validateNonNegativeInteger,
  validateNonNegativeNumberAtMost,
  validateNumberAtMost,
  validatePositiveIntegerAtMost,
  validatePositiveNumber,
} from "../content/validation/fields.ts";
export { validateAssetReference } from "../content/validation/references.ts";
export { MAX_ACTIVE_ENEMY_BULLETS } from "../content/runtime-budgets.ts";

/** collection の必須の形、各 definition の検証、id の namespace と重複を順番に確かめる。 */
export function validateFeatureCollection(
  collection: keyof FeatureContentRegistry,
  namespace: string,
  definitions: readonly { id: string }[] | undefined,
  errors: CoreError[],
  validate: (record: Record<string, unknown>, errors: CoreError[]) => void,
): void {
  const path = `content.features.${collection}`;
  const start = errors.length;
  const { items } = validateObjectArray(path, definitions, errors);
  for (const { index, record } of items) {
    validateContentItem(`${path}[${index}]`, namespace, record, errors, () => {
      validateNonEmptyString(`${namespace}.id`, record.id, errors);
      validatePositiveInteger(`${namespace}.version`, record.version, errors);
      validate(record, errors);
    });
  }
  if (definitions && errors.length === start) {
    validateUniqueIds(namespace, `features.${collection}`, definitions, errors);
  }
}

/** nested object を型と許可 key の両方で検証し、field ごとの検証へ渡す。 */
export function validateObjectFields(
  path: string, value: unknown, keys: readonly string[], errors: CoreError[],
): Record<string, unknown> | null {
  const record = asRecord(value);
  if (!record) {
    errors.push({ code: "definition.invalidShape", message: `${path} must be an object` });
    return null;
  }
  validateAllowedKeys(path, record, keys, errors);
  return record;
}

/** 検証済みの collection から game definition が選んだ rule を取り出す。 */
export function resolveDefaultRule<T extends { id: string }>(
  namespace: "affinity" | "rank", id: unknown, rules: readonly T[], errors: CoreError[],
): T | undefined {
  const schemaPath = namespace === "affinity" ? "defaultAffinityRulesId" : "defaultRankRuleId";
  if (typeof id !== "string") {
    errors.push({ code: "definition.invalidShape", message: `${schemaPath} must be a string`, schemaPath });
    return undefined;
  }
  const context = { schemaPath, targetId: id, referrerId: "gameDefinition" };
  if (!validateNamespacedReference(schemaPath, namespace, id, errors, context)) {
    return undefined;
  }
  const rule = rules.find((candidate) => candidate.id === id);
  if (!rule) {
    errors.push({
      code: namespace === "affinity" ? "affinity.notFound" : "rank.notFound",
      message: `Unknown ${namespace} rule: ${id}`,
      ...context,
    });
  }
  return rule;
}
