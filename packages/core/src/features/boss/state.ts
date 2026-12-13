import type { Encounter } from "./content.ts";

export type Change = Readonly<{ tick: number; phase: number }>;
export type BossState = Readonly<{
  status: "pending" | "active" | "defeated" | "escaped";
  entityId: number | null;
  endTick: number | null;
  changes: readonly Change[];
}>;

export const pending: BossState = { status: "pending", entityId: null, endTick: null, changes: [] };

/** ダメージは tick 内の全命中とボムをまとめた後の HP で評価。複数の境界を越えても遷移は一度。 */
export function phaseForHp({ boss }: Encounter, hp: number): number {
  return boss.phases?.findIndex(({ hpTo }) => hp > hpTo) ?? 0;
}

export function currentPhase(state: BossState): number {
  return state.changes.at(-1)?.phase ?? 0;
}
