import type {
  BossDefinition,
  BossPhaseDefinition,
  EnemyId,
  GameEvent,
  GameFrame,
  StageDefinition,
} from "@danmaku-kit/core";

const phase: BossPhaseDefinition = { id: "final", hpTo: 0, pattern: "pattern.final" };
const boss: BossDefinition = { enemy: "enemy.scout", warningTicks: 60 };
export const stageBoss: StageDefinition["boss"] = { ...boss, phases: [phase] };

// @ts-expect-error the stage must specify a warning duration, including 0 to suppress the warning.
export const noWarning: BossDefinition = { enemy: "enemy.scout" };
// @ts-expect-error stage bosses must point to an enemy definition.
export const wrongEnemy: BossDefinition = { ...boss, enemy: "player.default" };
// @ts-expect-error the HP threshold is required even in the final phase.
export const noThreshold: BossPhaseDefinition = { id: "final", pattern: "pattern.final" };
// @ts-expect-error phase programs must refer to a pattern definition.
export const wrongPattern: BossPhaseDefinition = { ...phase, pattern: "path.final" };

export function readFrame(frame: GameFrame) {
  const current = frame.state.features?.boss;
  if (!current) return;
  const id: EnemyId = current.enemyId;
  const entityId: number | null = current.entityId;
  const phaseId: string | null = current.phaseId;
  const spawnTick: number = current.spawnTick;
  const status: "pending" | "active" | "defeated" | "escaped" = current.status;
  // @ts-expect-error feature state is a read-only projection.
  current.phaseId = "next";
  return { id, entityId, phaseId, spawnTick, status };
}

export function phaseNotice(event: GameEvent): string | null {
  if (event.type === "bossPhaseChanged") {
    const phaseId: string = event.phaseId;
    return phaseId;
  }
  return event.type === "bossAppeared" ? event.phaseId : null;
}
