import type { InputFrame } from "@danmaku-kit/core";
import type { Flight } from "../runtime/flight.ts";
import type { Effects } from "../runtime/effects.ts";

/** dev/test 用。実ゲームと同じ入力処理・演出で固定 tick を進める。 */
export function installDebug(
  state: () => { screen: string; flight?: Flight; effects: Effects; sound: boolean; audioStatus: string },
  advance: (commands: (InputFrame | undefined)[] | null) => void,
): void {
  Object.assign(window, {
    __ORBITFALL__: {
      advance,
      read() {
        const { screen, flight, effects, sound, audioStatus } = state();
        return {
          screen, sound, audioStatus, tick: flight?.tick, stage: flight?.sector.id, frame: flight?.frame,
          score: flight?.score, replay: flight?.replaying, hp: flight?.bossHp, effects: effects.items,
        };
      },
    },
  });
}
