import type {
  LoadedGame, ReplayFrame, ReplayPlayback, ReplaySession, SerializedReplayPlaybackState, StageSession,
} from "../api-types.ts";
import type { GameDefinition } from "../content/types.ts";
import type { InputFrame } from "../input/input-frame.ts";
import { parseInputFrame } from "../input/parse-input-frame.ts";
import { coreError, okResult } from "../result.ts";
import type { CoreResult } from "../result.ts";
import { canonicalizeEnabledFeatures, SERIALIZED_INPUT_FORMAT_VERSION } from "../serialization/metadata.ts";
import type { SerializedGameState } from "../serialization/types.ts";
import { asRecord, isNonNegativeSafeInteger, isPlainObjectContainer } from "../shared/guards.ts";
import { deepFreezePlainData } from "../shared/immutable.ts";
import { compareReplayCompatibility, validateReplayMetadataForComparison } from "./compatibility.ts";

/** 長い入力列も各 frame に個別に plain data の上限を適用する。getter は呼ばない。 */
function readDataField(value: object, key: string | number): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field?.enumerable && "value" in field ? field.value : undefined;
}

function validatePlayback(raw: unknown, definition: GameDefinition, coreVersion: string): CoreResult<ReplayPlayback> {
  try {
    if (!isPlainObjectContainer(raw) || Object.getOwnPropertyNames(raw).length !== 2) {
      return coreError("replay.metadataInvalid", "A replay must contain only metadata and inputs");
    }
    const recorded = validateReplayMetadataForComparison(readDataField(raw as object, "metadata"), "expected");
    if (!recorded.ok) {
      return coreError("replay.metadataInvalid", recorded.diagnostics[0]!.message);
    }
    const current = validateReplayMetadataForComparison({
      ...recorded.value,
      coreVersion,
      schemaVersion: definition.schemaVersion,
      contentVersion: definition.content.version,
      inputFormatVersion: SERIALIZED_INPUT_FORMAT_VERSION,
      enabledFeatures: canonicalizeEnabledFeatures(definition.enabledFeatures),
    }, "actual");
    if (!current.ok) {
      return coreError("replay.metadataInvalid", current.diagnostics[0]!.message);
    }
    const compatibility = compareReplayCompatibility(recorded.value, current.value);
    if (compatibility.errors.length > 0) {
      return coreError("replay.incompatible", compatibility.errors[0]!.message);
    }
    const source = readDataField(raw as object, "inputs");
    const length = Array.isArray(source) ? Object.getOwnPropertyDescriptor(source, "length")?.value : null;
    if (!Array.isArray(source) || !isNonNegativeSafeInteger(length) || Object.getOwnPropertySymbols(source).length !== 0
      || Object.getOwnPropertyNames(source).length !== length + 1) {
      return coreError("replay.invalidInputs", "Replay inputs must be a dense array");
    }
    if (length === 0) {
      return coreError("replay.truncated", "The replay has no input for tick 0");
    }
    const inputs: InputFrame[] = [];
    for (let tick = 0; tick < length; tick += 1) {
      const parsed = parseInputFrame(deepFreezePlainData(readDataField(source, tick)), recorded.value.enabledFeatures);
      if (!parsed.ok || parsed.value.tick !== tick) {
        return coreError("replay.invalidInputs", `Invalid input for tick ${tick}: ${parsed.ok ? "tick mismatch" : parsed.errors[0]!.message}`);
      }
      inputs.push(parsed.value);
    }
    return okResult(Object.freeze({ metadata: recorded.value, inputs: Object.freeze(inputs) }), compatibility.warnings);
  } catch {
    return coreError("replay.invalidInputs", "Replay must contain plain data");
  }
}

/** プロパティの挿入順には依存せず、配列の順は保って検証済みの snapshot を比較する。 */
function sameSnapshot(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameSnapshot(value, right[index]));
  }
  const a = asRecord(left);
  const b = asRecord(right);
  return !!a && !!b && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every((key) => Object.hasOwn(b, key) && sameSnapshot(a[key], b[key]));
}

/** cursor だけを取り出す。残りは accessor や列挙できない field もそのまま通常の restore に検査させる。 */
function splitCheckpoint(value: unknown, inputCount: number): { cursor: number; snapshot: SerializedGameState } | null {
  if (!isPlainObjectContainer(value)) {
    return null;
  }
  try {
    const { replayCursor, ...fields } = Object.getOwnPropertyDescriptors(value as object);
    const cursor: unknown = replayCursor?.enumerable ? replayCursor.value : undefined;
    if (!isNonNegativeSafeInteger(cursor) || cursor !== fields.expectedTick?.value || cursor > inputCount) {
      return null;
    }
    return { cursor, snapshot: Object.create(null, fields) as SerializedGameState };
  } catch {
    return null;
  }
}

/**
 * stage / player / difficulty の存在は通常の startStage と同じ検証を通す。
 * 途中再開では snapshot 自身の検証に加えて先頭からその位置まで再生し、seed や入力と矛盾する snapshot の混入を防ぐ。
 */
export function startPlayback(
  game: Pick<LoadedGame, "startStage" | "restore">,
  definition: GameDefinition,
  coreVersion: string,
  raw: ReplayPlayback,
  resume?: Readonly<{ state: SerializedReplayPlaybackState }>,
): CoreResult<ReplaySession> {
  const playback = validatePlayback(raw, definition, coreVersion);
  if (!playback.ok) {
    return playback;
  }
  const { metadata, inputs } = playback.value;
  const { stageId, difficulty, playerId, seed } = metadata;
  const started = game.startStage({ stageId, difficulty, playerId, seed });
  if (!started.ok) {
    return started;
  }
  if (!resume) {
    return okResult(playbackSession(started.value, inputs, 0), playback.warnings);
  }
  const checkpoint = splitCheckpoint(resume.state, inputs.length);
  if (!checkpoint) {
    return coreError("replay.invalidCheckpoint", "replayCursor must equal expectedTick and fit the input sequence");
  }
  const { cursor, snapshot } = checkpoint;
  const restored = game.restore(snapshot);
  if (!restored.ok) {
    return restored;
  }
  const reference = playbackSession(started.value, inputs, 0);
  for (let i = 0; i < cursor; i += 1) {
    const frame = reference.tick();
    if (!frame.ok) {
      return frame;
    }
  }
  const expected = started.value.serialize();
  if (!expected.ok) {
    return expected;
  }
  const actual = restored.value.serialize();
  if (!actual.ok) {
    return actual;
  }
  if (!sameSnapshot(actual.value, expected.value)) {
    return coreError("replay.invalidCheckpoint", "Snapshot does not match the replay at this cursor");
  }
  return okResult(playbackSession(restored.value, inputs, cursor), playback.warnings);
}

/** 再生の終了は最後の frame で 1 回だけ通知する。入力と終了時刻の不整合は以後も同じ error にする。 */
function playbackSession(stage: StageSession, inputs: readonly InputFrame[], cursor: number): ReplaySession {
  let failure: CoreResult<never> | null = null;
  const mismatch = (code: "replay.truncated" | "replay.extraInputs", message: string): CoreResult<never> => {
    failure = coreError<never>(code, message);
    return failure;
  };
  return Object.freeze({
    tick(): CoreResult<ReplayFrame> {
      if (failure) {
        return failure;
      }
      const input = inputs[cursor];
      if (!input) {
        return coreError("replay.ended", "The replay is already finished");
      }
      const result = stage.tick(input);
      if (!result.ok) {
        return result;
      }
      cursor += 1;
      const replayFinished = result.value.state.status !== "playing";
      if (replayFinished && cursor < inputs.length) {
        return mismatch("replay.extraInputs", `Replay has extra inputs after tick ${input.tick}`);
      }
      if (!replayFinished && cursor === inputs.length) {
        return mismatch("replay.truncated", `Replay ended during the stage at tick ${input.tick}`);
      }
      return okResult(Object.freeze({ ...result.value, replayFinished }));
    },
    serialize(): CoreResult<SerializedReplayPlaybackState> {
      if (failure) {
        return failure;
      }
      const state = stage.serialize();
      return state.ok ? okResult(Object.freeze({ ...state.value, replayCursor: cursor })) : state;
    },
  });
}
