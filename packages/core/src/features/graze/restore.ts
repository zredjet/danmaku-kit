import type { FeatureRestoreContext } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import type { CoreResult } from "../../basic/result.ts";
import type { SerializedJsonValue } from "../../basic/serialization/types.ts";
import { asRecord, hasOnlyKeys, isNonNegativeSafeInteger, isPositiveSafeInteger } from "../../basic/shared/guards.ts";
import { inGrazeRing } from "./systems.ts";
import type { GrazeState } from "./systems.ts";

/** 入力履歴は snapshot にない。発射数の上限、生存中の敵弾、最後の tick から確定できる条件を検証する。 */
export function restoreGrazeState(payload: SerializedJsonValue, context: FeatureRestoreContext<null>): CoreResult<GrazeState> {
  const record = asRecord(payload);
  if (!record || !hasOnlyKeys(record, ["count", "bulletIds"]) || !isNonNegativeSafeInteger(record.count)
    || !Array.isArray(record.bulletIds)) {
    return coreError("state.invalidShape", "graze state must contain a non-negative count and a bulletIds array");
  }
  const { count, bulletIds } = record;
  const once = context.player.graze!.oncePerBullet;
  const bullets = context.activeEntities.filter((entity) => entity.kind === "enemyBullet");
  const player = context.activeEntities.find((entity) => entity.kind === "player")!;
  const maxRemoved = context.maxEnemyBulletSpawns - bullets.length;
  if (maxRemoved < 0 || bulletIds.length > count || (!once && bulletIds.length > 0)
    || (once && count - bulletIds.length > maxRemoved)) {
    return coreError("state.invalidShape", "graze count or bulletIds exceed the possible enemy bullet history");
  }
  const active = new Set(bullets.map((bullet) => bullet.id));
  let previous = 0;
  for (const id of bulletIds) {
    if (!isPositiveSafeInteger(id) || id <= previous || !active.has(id)) {
      return coreError("state.invalidShape", "graze bulletIds must reference active enemy bullets in strictly ascending order");
    }
    previous = id;
  }
  // 被弾直後と無傷のときは直近の判定が有効。無敵が 0 に戻った tick は snapshot だけでは区別できない。
  const life = context.player.life;
  const wasVulnerable = !context.protectedLastTick
    && (player.lives === life.initialLives || player.invincibleTicksRemaining === life.invincibleTicksAfterHit);
  const invincibleTicks = player.invincibleTicksRemaining > 0 ? life.invincibleTicksAfterHit - player.invincibleTicksRemaining : 0;
  const tracked = new Set(bulletIds);
  let requiredCount = 0;
  // 消えた弾は最初の enemy spawn から直前の tick まで、生存中の弾は生成後だけが判定可能な期間。
  const firstSpawn = context.stage.timeline[0]?.tick ?? context.expectedTick;
  const elapsed = Math.max(0, context.expectedTick - firstSpawn);
  let maxRepeatedCount = maxRemoved * Math.max(0, elapsed - 1);
  for (const bullet of bullets) {
    const dx = bullet.position.x - player.position.x;
    const dy = bullet.position.y - player.position.y;
    const inRing = inGrazeRing(context.player, bullet.collisionRadius, dx * dx + dy * dy);
    if (wasVulnerable && inRing) {
      requiredCount += 1;
      if (once && !tracked.has(bullet.id)) {
        return coreError("state.invalidShape", "graze state is missing an active bullet in the graze ring");
      }
    }
    const skipped = Math.max(invincibleTicks, inRing ? 0 : 1);
    const eligibleTicks = Math.max(0, bullet.ageTicks - skipped);
    maxRepeatedCount += eligibleTicks;
    if (tracked.has(bullet.id) && eligibleTicks === 0) {
      return coreError("state.invalidShape", "an active bullet has no tick on which it could have been grazed");
    }
  }
  if (count < requiredCount || (elapsed === 1 && count !== requiredCount) || (!once && count > maxRepeatedCount)) {
    return coreError("state.invalidShape", "graze count is inconsistent with the possible collision ticks");
  }
  return okResult({ count, bulletIds });
}
