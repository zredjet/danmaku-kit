import type { GameDefinition } from "../../basic/content/types.ts";
import {
  MAX_ACTIVE_ENEMY_BULLETS,
  validateAllowedKeys,
  validateAssetReference,
  validateContentItem,
  validateFeatureCollection,
  validateNamespacedReference,
  validateNonEmptyString,
  validateNonNegativeInteger,
  validateNumberAtMost,
  validateObjectArray,
  validateObjectFields,
  validatePositiveInteger,
  validatePositiveNumber,
} from "../../basic/extension/content-validation.ts";
import { errorResult, okResult } from "../../basic/result.ts";
import type { CoreError, CoreResult } from "../../basic/result.ts";

/** 一度に上限まで弾を消しても加点量が安全な整数に収まる範囲。 */
const MAX_SCORE_PER_BULLET = Math.floor(Number.MAX_SAFE_INTEGER / MAX_ACTIVE_ENEMY_BULLETS);

/** ボム本体と自機の装備、敵弾の消去可否を検証する（design 9.4 / 9.7）。 */
export function loadBombContent(definition: GameDefinition): CoreResult<null> {
  const errors: CoreError[] = [];
  const bombs = definition.content.features?.bombs;
  validateFeatureCollection("bombs", "bomb", bombs, errors, validateBomb);
  definition.content.players.forEach((player, index) => {
    validateContentItem(`content.players[${index}]`, "player", player, errors, () => {
      const equipped = validateObjectFields("player.bomb", player.bomb, ["definition"], errors);
      if (equipped && equipped.definition !== null) {
        validateNonEmptyString("player.bomb.definition", equipped.definition, errors);
      }
    });
  });
  definition.content.bullets.forEach((bullet, index) => {
    if (bullet.clearOnBomb !== undefined && typeof bullet.clearOnBomb !== "boolean") {
      errors.push({
        code: "definition.invalidShape", message: "bullet.clearOnBomb must be a boolean",
        schemaPath: `content.bullets[${index}].clearOnBomb`, referrerId: bullet.id,
      });
    }
  });
  if (!bombs || errors.length > 0) {
    return errorResult(errors);
  }

  const assets = new Set(definition.content.assetKeys.keys);
  bombs.forEach((bomb, index) => validateAssetReference(
    bomb.asset, assets, { schemaPath: `content.features.bombs[${index}].asset`, referrerId: bomb.id }, errors,
  ));
  const ids = new Set(bombs.map((bomb) => bomb.id));
  definition.content.players.forEach((player, index) => {
    const targetId = player.bomb!.definition;
    if (targetId === null) {
      return;
    }
    const context = { schemaPath: `content.players[${index}].bomb.definition`, referrerId: player.id, targetId };
    if (validateNamespacedReference("player.bomb.definition", "bomb", targetId, errors, context) && !ids.has(targetId)) {
      errors.push({ code: "bomb.notFound", message: `Bomb not found: ${targetId}`, ...context });
    }
  });
  return errors.length > 0 ? errorResult(errors) : okResult(null);
}

function validateBomb(bomb: Record<string, unknown>, errors: CoreError[]): void {
  validateAllowedKeys("bomb", bomb, ["id", "version", "asset", "cost", "inventory", "invincibleTicks", "effects"], errors);
  validateNonEmptyString("bomb.asset", bomb.asset, errors);
  validatePositiveInteger("bomb.cost", bomb.cost, errors);
  validatePositiveInteger("bomb.invincibleTicks", bomb.invincibleTicks, errors);
  const inventory = validateObjectFields("bomb.inventory", bomb.inventory, ["initialBombs", "maxBombs", "refill"], errors);
  if (inventory) {
    validateNonNegativeInteger("bomb.inventory.initialBombs", inventory.initialBombs, errors);
    validatePositiveInteger("bomb.inventory.maxBombs", inventory.maxBombs, errors);
    validateNumberAtMost("bomb.inventory.initialBombs", inventory.initialBombs, inventory.maxBombs, "bomb.inventory.maxBombs", errors);
    validateNumberAtMost("bomb.cost", bomb.cost, inventory.maxBombs, "bomb.inventory.maxBombs", errors);
    const refill = validateObjectFields("bomb.inventory.refill", inventory.refill, ["type"], errors);
    if (refill && refill.type !== "none") {
      errors.push({ code: "definition.invalidShape", message: "bomb.inventory.refill.type must be none" });
    }
  }
  const seen = new Set<string>();
  for (const { record, index } of validateObjectArray("bomb.effects", bomb.effects, errors).items) {
    const path = `bomb.effects[${index}]`;
    if (typeof record.type === "string" && seen.has(record.type)) {
      errors.push({ code: "definition.invalidConstraint", message: `${path}.type must not repeat a bomb effect` });
    }
    if (typeof record.type === "string") {
      seen.add(record.type);
    }
    validateEffect(record, path, errors);
  }
}

function validateEffect(effect: Record<string, unknown>, path: string, errors: CoreError[]): void {
  switch (effect.type) {
    case "clearBullets":
      validateAllowedKeys(path, effect, ["type", "target", "radius", "scorePerBullet"], errors);
      if (effect.target !== "enemyBullet") {
        errors.push({ code: "definition.invalidShape", message: `${path}.target must be enemyBullet` });
      }
      validateNonNegativeInteger(`${path}.scorePerBullet`, effect.scorePerBullet, errors);
      validateNumberAtMost(`${path}.scorePerBullet`, effect.scorePerBullet, MAX_SCORE_PER_BULLET, String(MAX_SCORE_PER_BULLET), errors);
      break;
    case "damageEnemies":
      validateAllowedKeys(path, effect, ["type", "damage", "radius"], errors);
      validatePositiveNumber(`${path}.damage`, effect.damage, errors);
      break;
    case "emitEvent":
      validateAllowedKeys(path, effect, ["type", "event"], errors);
      if (effect.event !== "bombUsed") {
        errors.push({ code: "definition.invalidShape", message: `${path}.event must be bombUsed` });
      }
      return;
    default:
      errors.push({ code: "definition.invalidShape", message: `${path}.type must be clearBullets, damageEnemies or emitEvent` });
      return;
  }
  if (effect.radius !== "fullScreen") {
    errors.push({ code: "definition.invalidShape", message: `${path}.radius must be fullScreen` });
  }
}
