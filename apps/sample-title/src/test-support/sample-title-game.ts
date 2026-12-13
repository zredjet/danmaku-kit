import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createDanmakuCore,
  type DanmakuCore,
  type GameDefinition,
  type LoadedGame,
  type StageSession,
} from "@danmaku-kit/core";
import { affinityFeature } from "@danmaku-kit/core/features/affinity";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { rankFeature } from "@danmaku-kit/core/features/rank";
import { formatValidateContentHuman, loadValidatedGameDefinition } from "@danmaku-kit/validate-content";

const sampleTitleRoot = fileURLToPath(new URL("../../", import.meta.url));

/** sample title の content を content plugin と同じ validate-content の API で検証して返す。 */
export async function loadSampleTitleDefinition(): Promise<GameDefinition> {
  const loaded = await loadValidatedGameDefinition({
    gameDefinitionPath: path.join(sampleTitleRoot, "config/game-definition.yaml"),
    contentRoot: path.join(sampleTitleRoot, "content"),
  });
  if (!loaded.ok) {
    throw new Error(formatValidateContentHuman(loaded.runResult.output));
  }
  return loaded.definition;
}

/** `src/main.ts` と同じく、sample content が使う optional feature を登録した Core。 */
export function createSampleTitleCore(): DanmakuCore {
  return createDanmakuCore({ features: [bombFeature, grazeFeature, affinityFeature, rankFeature, pickupFeature, bossFeature] });
}

/** sample title の content を Core に load した `LoadedGame` を返す。 */
export async function loadSampleTitleGame(): Promise<LoadedGame> {
  const game = createSampleTitleCore().load(await loadSampleTitleDefinition());
  if (!game.ok) {
    throw new Error(JSON.stringify(game.errors));
  }
  return game.value;
}

/** sample title の content を Core に load し、`stage.stage_01` を指定 seed で開始した session を返す。 */
export async function startSampleTitleStage(seed: string): Promise<StageSession> {
  const session = (await loadSampleTitleGame()).startStage({ stageId: "stage.stage_01", difficulty: "normal", seed });
  if (!session.ok) {
    throw new Error(JSON.stringify(session.errors));
  }
  return session.value;
}
