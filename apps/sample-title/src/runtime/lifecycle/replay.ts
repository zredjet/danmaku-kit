import type { InputFrame, ReplayPlayback, ReplaySession, SerializedGameState } from "@danmaku-kit/core";

import { recordInput } from "../input/record-input.ts";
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
  return stageRecording(seed, saved.value, inputs);
}

/** 通し・練習ともに、完了した 1 面の tick 0 からの記録だけを再生形式にする。 */
export function stageRecording(
  seed: string, saved: SerializedGameState, inputs: readonly InputFrame[],
): ReplayPlayback {
  if (saved.state.stageStatus === "playing" || inputs.length !== saved.expectedTick
    || inputs.some((input, index) => input.tick !== index)) {
    throw new Error("expected a complete stage recording");
  }
  const {
    coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures,
  } = saved;
  return Object.freeze({
    metadata: Object.freeze({
      coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId,
      enabledFeatures: Object.freeze([...enabledFeatures]), seed,
    }),
    inputs: Object.freeze(inputs.map(recordInput)),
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
