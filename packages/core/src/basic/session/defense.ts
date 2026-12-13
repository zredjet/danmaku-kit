import type { RuntimeEntityState } from "../entities/runtime-entity.ts";
import type { FeatureDefenseContext, FeatureGameEvent } from "../extension/feature-module.ts";
import type { LoadedContentIndex } from "../content/content-index.ts";

type Defense = FeatureDefenseContext<unknown>;
type Bomb = Parameters<Defense["useBomb"]>[0];
type Affinity = Parameters<Defense["setAffinity"]>[0];

/** 防御入力を timeline 前に受け取り、同 tick に発生した弾も移動後の位置で処理する。 */
export function createTickDefense(content: Pick<LoadedContentIndex, "bulletsById" | "enemiesById">) {
  let bomb: Bomb | undefined;
  let affinity: Affinity | undefined;
  let protectedPlayer = false;
  return {
    actions: {
      protectPlayer() { protectedPlayer = true; },
      useBomb(options: Bomb) { bomb = options; },
      setAffinity(options: Affinity) { affinity = options; },
    },
    resolve(entities: readonly RuntimeEntityState[], tick: number, emit: (event: FeatureGameEvent) => void) {
      const cleared: number[] = [];
      const absorbed: number[] = [];
      const player = entities.find((entity) => entity.kind === "player")!;
      const remaining = !bomb?.clearBullets && !affinity ? entities : entities.filter((entity) => {
        if (entity.kind !== "enemyBullet") {
          return true;
        }
        const bullet = content.bulletsById.get(entity.definitionId)!;
        if (bomb?.clearBullets && bullet.clearOnBomb !== false) {
          cleared.push(entity.id);
          return false;
        }
        if (affinity?.absorbs(bullet.affinity ?? "none")) {
          const dx = player.position.x - entity.position.x;
          const dy = player.position.y - entity.position.y;
          const radius = player.collisionRadius + entity.collisionRadius;
          if (dx * dx + dy * dy <= radius * radius) {
            absorbed.push(entity.id);
            return false;
          }
        }
        return true;
      });
      if (cleared.length) {
        emit({ type: "bulletsCleared", bulletIds: cleared as [number, ...number[]], tick });
      }
      if (absorbed.length) {
        emit({ type: "bulletsAbsorbed", bulletIds: absorbed as [number, ...number[]], tick });
      }
      return {
        remaining,
        protectedPlayer,
        clearedBulletCount: cleared.length,
        bombUsed: !!bomb,
        damage: bomb?.damage ?? 0,
        shotMultiplier: affinity
          ? (id: string) => affinity!.shotMultiplier(content.enemiesById.get(id)!.affinity ?? "none")
          : undefined,
      };
    },
  };
}
