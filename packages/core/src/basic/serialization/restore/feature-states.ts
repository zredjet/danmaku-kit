import { freezeFeatureState } from "../../extension/feature-module.ts";
import type { FeatureRestoreContext, FeatureStageBase, LoadedFeature, PatternHistory } from "../../extension/feature-module.ts";
import { coreError, okResult } from "../../result.ts";
import type { CoreResult } from "../../result.ts";
import type { CommittedFeatureState } from "../../state/committed-state.ts";
import type { SerializedEnabledFeatureState } from "../types.ts";
import type { SpawnModifiers } from "../../shared/pattern-modifiers.ts";

/** 発射元を検証する前に、各形態で使った pattern とその期間を取り出す。 */
export function restorePatternHistory(
  states: readonly SerializedEnabledFeatureState[],
  provider: LoadedFeature | undefined,
  context: FeatureStageBase & Readonly<{ expectedTick: number }>,
): CoreResult<PatternHistory | null> {
  if (!provider?.module.restorePatternHistory) return okResult(null);
  const state = states.find((entry) => entry.feature === provider.module.feature);
  if (!state || state.stateVersion !== provider.module.stateVersion) {
    return coreError("state.featureMismatch", "Missing or incompatible pattern history");
  }
  return provider.module.restorePatternHistory(state.payload, { ...context, content: provider.content });
}

/** 時刻表の復元だけを先に行う。実体との照合は全 entity の検証後に restoreState で行う。 */
export function restorePatternModifiers(
  states: readonly SerializedEnabledFeatureState[],
  provider: LoadedFeature | undefined,
  context: FeatureStageBase & Readonly<{ expectedTick: number }>,
): CoreResult<readonly SpawnModifiers[] | undefined> {
  if (!provider?.module.restoreModifiers) {
    return okResult(undefined);
  }
  const state = states.find((entry) => entry.feature === provider.module.feature);
  if (!state || state.stateVersion !== provider.module.stateVersion) {
    return coreError("state.featureMismatch", "missing or incompatible feature state for pattern modifiers");
  }
  return provider.module.restoreModifiers(state.payload, { ...context, content: provider.content });
}

/**
 * 形を検証済みの `enabledFeatureStates` を、有効な feature の module で committed の feature state にする。
 *
 * 重複と canonical feature order の違反は `parseRestoreDeterministicPayload()` が `state.invalidShape` にしている。ここでは有効な feature
 * ごとにちょうど 1 つの state があり（余分、欠落、module のない feature は `state.featureMismatch`）、`stateVersion` が module と一致する
 * （違えば `state.featureMismatch`）ことを確かめる。payload の形と spawn から到達できるかは module の `restoreState()` が検証する。
 */
export function restoreFeatureStates(
  states: readonly SerializedEnabledFeatureState[],
  features: readonly LoadedFeature[],
  context: Omit<FeatureRestoreContext<unknown>, "content">,
): CoreResult<readonly CommittedFeatureState[]> {
  if (states.length !== features.length || states.some((state, index) => state.feature !== features[index]!.module.feature)) {
    return coreError(
      "state.featureMismatch",
      "state.enabledFeatureStates must have one state for each enabled feature module",
    );
  }
  const restored: CommittedFeatureState[] = [];
  let defense: ReturnType<NonNullable<LoadedFeature["module"]["defenseHistory"]>> | undefined;
  for (const [index, { module, content }] of features.entries()) {
    const state = states[index]!;
    if (state.stateVersion !== module.stateVersion) {
      return coreError("state.featureMismatch", `unsupported ${module.feature} feature stateVersion: ${state.stateVersion}`);
    }
    const value = module.restoreState(state.payload, { ...context, content, ...defense });
    if (!value.ok) {
      return value;
    }
    const restoredState = freezeFeatureState(value.value);
    if (restoredState === undefined) {
      return coreError("state.invalidShape", `restored ${module.feature} feature state must be JSON-compatible plain data`);
    }
    if (module.defenseHistory) {
      defense = module.defenseHistory(restoredState, { ...context, content });
    }
    restored.push(Object.freeze({ feature: module.feature, state: restoredState }));
  }
  return okResult(Object.freeze(restored));
}

/**
 * 有効な feature が spawn から `expectedTick` までに採番し得る entity id の数の合計。restore の allocation envelope に足す。
 */
export function countFeatureAllocations(
  features: readonly LoadedFeature[],
  context: FeatureStageBase & Readonly<{ expectedTick: number }>,
): number {
  return features.reduce((total, { module, content }) => total + (module.maxAllocations?.({ ...context, content }) ?? 0), 0);
}
