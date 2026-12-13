import type { ReplayPlayback, ReplaySession, SerializedGameState } from "@danmaku-kit/core";

import { StageLoop } from "../loop/stage-loop.ts";

export type ReplayStatus = "available" | "playback" | null;

/** 終了済みのステージの入力と、その stage の Core が確定した開始条件だけを保持する。 */
export function recordPlayback(seed: string, loop: StageLoop): ReplayPlayback | null {
  const inputs = loop.recordedInputs;
  if (!inputs || !loop.ended) {
    return null;
  }
  const saved = loop.serialize();
  if (!saved.ok) {
    return null;
  }
  const {
    coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures,
  } = saved.value;
  return Object.freeze({
    metadata: Object.freeze({
      coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures, seed,
    }),
    inputs: Object.freeze([...inputs]),
  });
}

/**
 * Core が再生を進める。loop も同じ入力列を読み、低速移動の判定表示と debug dump に反映する。
 * debug hook の snapshot は実プレイと同じ形に保ち、再生位置だけを除く。
 */
export function playbackLoop(session: ReplaySession, playback: ReplayPlayback): StageLoop {
  return new StageLoop({
    tick: () => session.tick(),
    serialize() {
      const saved = session.serialize();
      if (!saved.ok) {
        return saved;
      }
      const { replayCursor: _cursor, ...state } = saved.value;
      const value: SerializedGameState = Object.freeze(state);
      return { ...saved, value };
    },
  }, {
    sampleTicks: (first, count) => playback.inputs.slice(first, first + count),
    reset() {},
  }, { recordInputs: true });
}
