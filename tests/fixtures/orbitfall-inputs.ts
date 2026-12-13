import { createDanmakuCore } from "@danmaku-kit/core";
import type { GameDefinition, GameFrame, InputFrame, PlayerDefinition } from "@danmaku-kit/core";

const { simulation } = createDanmakuCore();
const decisionTicks = 10;
const directions = [
  [0, 0, false], [-1, 0, true], [1, 0, true], [-1, 0, false], [1, 0, false], [0, -1, true], [0, 1, true],
] as const;

/**
 * ステージごとに作り直し、先頭で pilot(0)、以降は pilot(tick, 直前のフレーム) を呼ぶ。
 * プレイヤーと同じ公開フレームだけを 10 tick ごとに読み、移動と通常射撃で攻略する。
 */
export function createOrbitfallPilot(definition: GameDefinition): (tick: number, previousFrame?: GameFrame) => InputFrame {
  const player = definition.content.players.find(({ id }) => id === definition.defaultPlayerId)!;
  let previous: GameFrame | undefined;
  let controls: Pick<InputFrame, "axes" | "held"> = { axes: { moveX: 0, moveY: 0 }, held: ["shot"] };
  return (tick, previousFrame) => {
    if (previousFrame && tick % decisionTicks === 0) {
      controls = steer(previousFrame, previous, player.movement);
      previous = previousFrame;
    }
    return { tick, ...controls, pressed: [], released: [] };
  };
}

// 直前の移動から敵と弾の進行方向を推定し、衝突しにくく、手前の敵の正面を取れる操作を選ぶ。
function steer(
  frame: GameFrame, previous: GameFrame | undefined, movement: PlayerDefinition["movement"],
): Pick<InputFrame, "axes" | "held"> {
  const entities = frame.state.entities;
  const player = entities.find(({ kind }) => kind === "player")!.position;
  const target = entities.filter(({ kind }) => kind === "enemy").sort((a, b) => b.position.y - a.position.y)[0];
  const targetX = target?.position.x ?? simulation.playerStartPosition.x;
  const before = new Map(previous?.state.entities.map(({ id, position }) => [id, position]));
  const threats = entities.flatMap(({ id, kind, position }) => {
    const origin = before.get(id);
    if (!origin || (kind !== "enemyBullet" && kind !== "enemy")) return [];
    return [{
      x: position.x - player.x, y: position.y - player.y,
      vx: (position.x - origin.x) / decisionTicks,
      vy: (position.y - origin.y) / decisionTicks,
      avoid: kind === "enemy" ? 28 : 11,
    }];
  });
  let best: typeof directions[number] = directions[0];
  let minimum = Infinity;
  for (const direction of directions) {
    const [dx, dy, focus] = direction;
    const speed = focus ? movement.focusSpeed : movement.speed;
    const nextX = player.x + decisionTicks * dx * speed;
    const nextY = player.y + decisionTicks * dy * speed;
    if (nextX < 10 || nextX > simulation.playfield.width - 10 || nextY < simulation.playfield.height - 150 || nextY > simulation.playfield.height - 18) continue;
    let cost = Math.abs(targetX - nextX) + 0.75 * Math.abs(396 - nextY);
    for (const { x, y, vx, vy, avoid } of threats) {
      for (let ahead = 1; ahead <= 16; ahead++) {
        const rx = x + (vx - dx * speed) * ahead;
        const ry = y + (vy - dy * speed) * ahead;
        const distanceSquared = rx * rx + ry * ry;
        if (distanceSquared < avoid * avoid) {
          cost += (17 - ahead) * 8 * (1 - distanceSquared / (avoid * avoid));
        }
      }
    }
    if (cost < minimum) {
      minimum = cost;
      best = direction;
    }
  }
  const [moveX, moveY, focus] = best;
  return { axes: { moveX, moveY }, held: focus ? ["shot", "focus"] : ["shot"] };
}
