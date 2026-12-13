import type { GameEvent } from "@danmaku-kit/core";

import type { GameLifecycleState } from "../lifecycle/game-lifecycle.ts";

type Point = Readonly<{ x: number; y: number }>;
type Pulse = Readonly<{ id: string; origin: Point; progress: number }>;

const DEFEAT = { stopMs: 20, shakeMs: 80, distance: 1 };
const BOMB = { stopMs: 50, shakeMs: 160, distance: 2 };
const PULSE_MS = 320;
const STILL = Object.freeze({ x: 0, y: 0 });

/**
 * 撃破とボムの反応を描画時間で進める。停止中も UI とキーボードは動かし、経過時間のうち
 * 停止分を除いた残りだけを固定 tick の時計に渡す。複数の撃破やボムの停止時間は加算しない。
 */
export class ImpactFeedback {
  readonly #reducedMotion: boolean;
  #shake = DEFEAT;
  #elapsed = PULSE_MS;
  #pulse: { id: string; origin: Point; age: number } | null = null;

  constructor(reducedMotion = false) {
    this.#reducedMotion = reducedMotion;
  }

  advance(deltaMs: number, lifecycle: GameLifecycleState): number {
    const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    if (!isActive(lifecycle)) {
      this.clear();
      // UI の入力でこの frame に pause を解く場合にも、停止中の時間を stage に渡さない。
      return lifecycle === "paused" ? 0 : delta;
    }
    const stop = Math.max(0, this.#shake.stopMs - this.#elapsed);
    this.#elapsed += delta;
    if (this.#pulse) {
      this.#pulse.age += delta;
      if (this.#pulse.age >= PULSE_MS) {
        this.#pulse = null;
      }
    }
    return Math.max(0, delta - stop);
  }

  /** pause、開始・終了、Preview のコマ送りでは画面を直ちに静止させる。 */
  observe(lifecycle: GameLifecycleState, events: readonly GameEvent[], player: Point | undefined): void {
    if (!isActive(lifecycle)) {
      this.clear();
      return;
    }
    const bomb = events.find((event) => event.type === "bombUsed");
    if (bomb && player) {
      this.#pulse = { id: bomb.bombId, origin: player, age: 0 };
    }
    if (this.#reducedMotion) {
      return;
    }
    if (bomb || events.some((event) => event.type === "entityDestroyed" && event.reason === "defeated")) {
      this.#shake = bomb ? BOMB : DEFEAT;
      this.#elapsed = 0;
    }
  }

  /** カメラだけを内部座標で最大 2 px 揺らす。乱数を消費せず Core の座標は変えない。 */
  get offset(): Point {
    if (this.#elapsed >= this.#shake.shakeMs) {
      return STILL;
    }
    const phase = Math.floor(this.#elapsed / 16) % 4;
    const amplitude = this.#shake.distance * (1 - this.#elapsed / this.#shake.shakeMs);
    return phase % 2 === 0
      ? { x: phase === 0 ? amplitude : -amplitude, y: 0 }
      : { x: 0, y: phase === 1 ? amplitude : -amplitude };
  }

  get pulse(): Pulse | null {
    if (!this.#pulse) {
      return null;
    }
    return { id: this.#pulse.id, origin: this.#pulse.origin, progress: this.#pulse.age / PULSE_MS };
  }

  get reducedMotion(): boolean {
    return this.#reducedMotion;
  }

  clear(): void {
    this.#elapsed = PULSE_MS;
    this.#pulse = null;
  }
}

function isActive(lifecycle: GameLifecycleState): boolean {
  return lifecycle === "playing" || lifecycle === "replayPlayback";
}
