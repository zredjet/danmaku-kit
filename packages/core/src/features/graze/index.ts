import { defineFeature } from "../../basic/extension/feature-module.ts";
import type { DanmakuCoreFeature } from "../../basic/extension/feature-module.ts";
import { loadGrazeContent } from "./content.ts";
import { restoreGrazeState } from "./restore.ts";
import { advanceGraze, retainActiveBullets } from "./systems.ts";
import type { GrazeState } from "./systems.ts";

/** グレイズの回数は得点から独立させる。弾と自機の状態も basic のままに保つ。 */
export const grazeFeature: DanmakuCoreFeature = defineFeature<GrazeState, null>({
  feature: "graze",
  stateVersion: 1,
  loadContent: loadGrazeContent,
  createInitialState: () => ({ count: 0, bulletIds: [] }),
  systems: { beforePlayerHit: advanceGraze, scoring: retainActiveBullets },
  serializeState: (state) => ({ count: state.count, bulletIds: state.bulletIds }),
  hashState: (state) => ({ count: state.count, bulletIds: state.bulletIds }),
  restoreState: restoreGrazeState,
  projectFrameState: (state) => ({ grazeCount: state.count }),
});
