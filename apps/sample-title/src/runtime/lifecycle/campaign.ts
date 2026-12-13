import type { ReadonlyGameState, StageId } from "@danmaku-kit/core";

export type Route = "campaign" | "practice";
type Result = Pick<ReadonlyGameState, "stageId" | "status" | "score">;

/**
 * 1 面を始めるときの進行状況。再挑戦は同じ値から新しい session を作り、次の面に進むときだけ新しい値を作る。
 * 残機、装備、seed、画面遷移は各タイトルが決める。
 */
export class Campaign {
  readonly #stages: readonly StageId[];
  readonly stageId: StageId;
  readonly index: number;
  readonly route: Route;
  readonly carried: number;

  private constructor(stages: readonly StageId[], route: Route, index: number, carried: number) {
    if (!Number.isInteger(index) || !stages[index]) throw new RangeError("stage index out of range");
    this.#stages = stages;
    this.index = index;
    this.stageId = stages[index];
    this.route = route;
    this.carried = carried;
    Object.freeze(this);
  }

  static start(stages: readonly StageId[], route: Route = "campaign", index = 0): Campaign {
    return new Campaign(Object.freeze([...stages]), route, index, 0);
  }

  canAdvance(result?: Result): boolean {
    return this.route === "campaign" && this.index + 1 < this.#stages.length
      && result?.stageId === this.stageId && result.status === "stageCleared";
  }

  next(result?: Result): Campaign {
    if (!result || !this.canAdvance(result)) throw new Error("cannot advance to the next stage");
    const total = this.carried + result.score;
    if (!Number.isSafeInteger(total) || result.score < 0) throw new RangeError("invalid campaign score");
    return new Campaign(this.#stages, this.route, this.index + 1, total);
  }
}
