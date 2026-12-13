import type { PlayerDefinition } from "../../basic/content/types.ts";
import type { FeatureBeforePlayerHitContext, FeatureScoringContext } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import type { CoreResult } from "../../basic/result.ts";

/** bulletIds は oncePerBullet のときだけ、グレイズした生存中の敵弾の id を昇順で持つ。 */
export type GrazeState = Readonly<{ count: number; bulletIds: readonly number[] }>;

/** 被弾判定の境界は含めず、外周に接した弾は含める。両方の半径に敵弾の半径を足す。 */
export function inGrazeRing(player: PlayerDefinition, bulletRadius: number, distanceSquared: number): boolean {
  const inner = player.collision.radius + bulletRadius;
  const outer = player.graze!.radius + bulletRadius;
  return distanceSquared > inner * inner && distanceSquared <= outer * outer;
}

/** 被弾判定の直前に、同じ grid から移動後の敵弾の候補を id 昇順で受け取る。 */
export function advanceGraze(state: GrazeState, context: FeatureBeforePlayerHitContext<null>): CoreResult<GrazeState> {
  const rule = context.player.graze!;
  const previous = new Set(state.bulletIds);
  const ids: number[] = [];
  for (const bullet of context.queryEnemyBullets(rule.radius)) {
    if (!previous.has(bullet.id) && inGrazeRing(context.player, bullet.collisionRadius, bullet.distanceSquared)) {
      ids.push(bullet.id);
    }
  }
  const [first, ...rest] = ids;
  if (first === undefined) {
    return okResult(state);
  }
  const count = state.count + ids.length;
  if (!Number.isSafeInteger(count)) {
    return coreError("stageSession.fatal", "graze count exceeded the safe integer range");
  }
  context.emitEvent({ type: "playerGrazed", tick: context.tick, bulletIds: [first, ...rest], total: count });
  return okResult({ count, bulletIds: rule.oncePerBullet ? [...state.bulletIds, ...ids].sort((a, b) => a - b) : [] });
}

/** 画面外へ消えた弾と、今回被弾して消えた弾を外す。無敵中も毎 tick 行う。 */
export function retainActiveBullets(state: GrazeState, context: FeatureScoringContext<null>): CoreResult<GrazeState> {
  if (state.bulletIds.length === 0) {
    return okResult(state);
  }
  const tracked = new Set(state.bulletIds);
  const bulletIds: number[] = [];
  for (const entity of context.entities) {
    if (entity.kind === "enemyBullet" && tracked.has(entity.id)) {
      bulletIds.push(entity.id);
    }
  }
  return okResult({ count: state.count, bulletIds });
}
