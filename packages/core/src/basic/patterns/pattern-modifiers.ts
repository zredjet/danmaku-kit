import { MAX_ENEMY_BULLET_SPEED_PER_AXIS } from "../content/runtime-budgets.ts";
import type { PatternModifiers } from "../shared/pattern-modifiers.ts";

/** tick と restore は同じ丸めと速度制限を使う。待ち時間が 0 の loop は作らない。 */
export function adjustedWait(ticks: number, frequency: number): number {
  return Math.max(1, Math.floor(ticks / frequency + 0.5));
}

export function adjustedSpeed(speed: number, modifiers?: PatternModifiers): number {
  return modifiers ? Math.min(speed * modifiers.speed, MAX_ENEMY_BULLET_SPEED_PER_AXIS) : speed;
}
