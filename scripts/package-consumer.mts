// リポジトリの外へコピーし、インストールした JS と .d.ts だけで型検査・実行する。
import { createDanmakuCore, type StageStatus } from "@danmaku-kit/core";
import { affinityFeature } from "@danmaku-kit/core/features/affinity";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { rankFeature } from "@danmaku-kit/core/features/rank";
import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";

// 配布版でも exports にない内部モジュールを開放しない。
for (const specifier of ["@danmaku-kit/core/dist/basic/core.js", "@danmaku-kit/validate-content/dist/cli.js"]) {
  try {
    await import(specifier);
    throw new Error("Unexpected deep import: " + specifier);
  } catch (error) {
    if ((error as { code?: string }).code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
  }
}

const core = createDanmakuCore({ features: [affinityFeature, bombFeature, grazeFeature, pickupFeature, rankFeature, bossFeature] });
for (const title of ["sample-title", "lumen-tide"]) {
  const result = await loadValidatedGameDefinition({
    gameDefinitionPath: `${title}/config/game-definition.yaml`,
    contentRoot: `${title}/content`,
  });
  if (!result.ok) throw new Error(JSON.stringify(result.runResult.output));
  const loaded = core.load(result.definition);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.errors));
  const stage = result.definition.content.stages[0]!;
  const started = loaded.value.startStage({ stageId: stage.id, difficulty: stage.difficulties[0]!, seed: "pack" });
  if (!started.ok) throw new Error(JSON.stringify(started.errors));
  const frame = started.value.tick({
    tick: 0, axes: { moveX: 0, moveY: 0 }, held: ["shot"], pressed: ["shot"], released: [],
  });
  if (!frame.ok) throw new Error(JSON.stringify(frame.errors));
  const status: StageStatus = frame.value.state.status;
  if (status !== "playing" || core.simulation.ticksPerSecond !== 60) throw new Error("Unexpected stage start");
  const saved = started.value.serialize();
  if (!saved.ok || !loaded.value.restore(saved.value).ok) throw new Error("Could not restore " + title);
}
