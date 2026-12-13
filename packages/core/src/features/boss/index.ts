import { defineFeature } from "../../basic/extension/feature-module.ts";
import type { DanmakuCoreFeature } from "../../basic/extension/feature-module.ts";
import { coreError, okResult } from "../../basic/result.ts";
import { loadBossContent } from "./content.ts";
import type { BossContent } from "./content.ts";
import { restoreBoss, restorePatternHistory } from "./restore.ts";
import { currentPhase, pending, phaseForHp } from "./state.ts";
import type { BossState } from "./state.ts";

export const bossFeature: DanmakuCoreFeature = defineFeature<BossState | null, BossContent>({
  feature: "boss",
  stateVersion: 1,
  loadContent: loadBossContent,
  createInitialState: ({ content, stage }) => content.has(stage.id) ? pending : null,
  systems: {
    spawn(state, context) {
      if (state?.status !== "pending") return okResult(state);
      const { content, stage, tick, emitEvent } = context;
      const { boss, spawnTick } = content.get(stage.id)!;
      const enemyId = boss.enemy;
      if (boss.warningTicks > 0 && tick === spawnTick - boss.warningTicks) {
        emitEvent({ type: "bossWarning", enemyId, tick, spawnTick });
      }
      if (tick !== spawnTick) return okResult(state);
      const enemy = context.entities.find((item) => item.kind === "enemy" && item.definitionId === enemyId);
      if (!enemy) return coreError("stageSession.fatal", "Missing scheduled boss");
      emitEvent({ type: "bossAppeared", tick, enemyId, entityId: enemy.id, phaseId: boss.phases?.[0]?.id ?? null });
      return okResult({ ...state, status: "active", entityId: enemy.id });
    },
    scoring(state, context) {
      if (state?.status !== "active") return okResult(state);
      const { content, stage, tick, entities, defeatedEnemies, restartPattern, emitEvent } = context;
      const encounter = content.get(stage.id)!;
      const enemyId = encounter.boss.enemy;
      const entityId = state.entityId!;
      const enemy = entities.find(({ id }) => id === entityId);
      if (!enemy) {
        // 移動の終端で退場した敵は当たり判定に進まない。撃破通知の有無で区別する。
        const defeated = defeatedEnemies.some(({ id }) => id === entityId);
        emitEvent({ type: defeated ? "bossDefeated" : "bossEscaped", tick, enemyId, entityId });
        return okResult({ ...state, status: defeated ? "defeated" : "escaped", endTick: tick });
      }
      if (enemy.kind !== "enemy" || enemy.hp === undefined) return coreError("stageSession.fatal", "Missing boss HP");
      const phase = phaseForHp(encounter, enemy.hp);
      if (phase === currentPhase(state)) return okResult(state);
      const next = encounter.boss.phases![phase]!;
      restartPattern(entityId, next.pattern);
      emitEvent({ type: "bossPhaseChanged", tick, enemyId, entityId, phaseId: next.id });
      return okResult({ ...state, changes: [...state.changes, { tick, phase }] });
    },
  },
  serializeState: (state) => state && ({
    status: state.status, entityId: state.entityId, endTick: state.endTick, changes: state.changes,
  }),
  hashState: (state) => state && ({
    status: state.status, entityId: state.entityId, endTick: state.endTick, changes: state.changes,
  }),
  restoreState: restoreBoss,
  restorePatternHistory,
  forcesGameOver: (state) => state?.status === "escaped",
  projectFrameState(state, { content, stage }) {
    if (!state) return {};
    const { boss, spawnTick } = content.get(stage.id)!;
    return {
      boss: {
        enemyId: boss.enemy, spawnTick, status: state.status, entityId: state.entityId,
        phaseId: state.status === "pending" ? null : boss.phases?.[currentPhase(state)]?.id ?? null,
      },
    };
  },
});
