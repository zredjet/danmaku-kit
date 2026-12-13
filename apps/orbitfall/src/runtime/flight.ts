import type {
  BossDefinition, CoreResult, GameDefinition, GameFrame, InputFrame, LoadedGame, ReplaySession, StageSession,
} from "@danmaku-kit/core";
import { recordInput } from "../../../sample-title/src/runtime/input/record-input.ts";
import { Campaign, type Route } from "../../../sample-title/src/runtime/lifecycle/campaign.ts";
import { stageRecording } from "../../../sample-title/src/runtime/lifecycle/replay.ts";

export const sectors = [
  { id: "stage.01_orbit", art: "orbit", name: "衛星軌道", title: "LOW ORBIT", color: "#62faff" },
  { id: "stage.02_reentry", art: "reentry", name: "地球降下", title: "REENTRY", color: "#ff986a" },
  { id: "stage.03_core", art: "facility", name: "地下炉心施設", title: "REACTOR", color: "#72ffb4" },
] as const;
export type Sector = typeof sectors[number];
const stageIds = sectors.map((sector) => sector.id);

export function unwrap<T>(result: CoreResult<T>): T {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join("\n"));
  return result.value;
}

/** 1 面 = 1 Core session。スコアを確定するのは、クリア後に次の面へ進むときだけ。 */
export class Flight {
  readonly sector: Sector;
  readonly boss: BossDefinition;
  readonly bossTick: number;
  readonly bossMax: number;
  readonly #game: LoadedGame;
  readonly #definition: GameDefinition;
  readonly #session: StageSession;
  readonly #seed: string;
  readonly #record: InputFrame[] = [];
  readonly #progress: Campaign;
  #playback?: { session: ReplaySession; inputs: readonly InputFrame[] };
  frame?: GameFrame;
  bossHp = 0;
  focus = false;
  kills = 0;
  tick = 0;

  constructor(game: LoadedGame, definition: GameDefinition, route: Route | Campaign, index = 0) {
    this.#game = game;
    this.#definition = definition;
    this.#progress = typeof route === "string" ? Campaign.start(stageIds, route, index) : route;
    this.sector = sectors[this.index]!;
    if (this.sector?.id !== this.#progress.stageId) throw new Error("unknown ORBITFALL stage");
    const stage = definition.content.stages.find((s) => s.id === this.sector.id)!;
    if (!stage.boss) throw new Error("ORBITFALL requires a boss in " + stage.id);
    this.boss = stage.boss;
    this.bossTick = stage.timeline.find((step) => step.action.enemy === this.boss.enemy)!.tick;
    this.bossMax = definition.content.enemies.find((e) => e.id === this.boss.enemy)!.hp;
    this.#seed = "orbitfall/" + stage.id;
    this.#session = unwrap(game.startStage({ stageId: stage.id, difficulty: "normal", seed: this.#seed }));
  }

  get index(): number { return this.#progress.index; }
  get route(): Route { return this.#progress.route; }
  get carried(): number { return this.#progress.carried; }
  get replaying(): boolean { return !!this.#playback; }
  get score(): number { return this.carried + (this.frame?.state.score ?? 0); }
  get cleared(): boolean { return this.frame?.state.status === "stageCleared"; }
  get canAdvance(): boolean {
    return !this.replaying && this.#progress.canAdvance(this.frame?.state);
  }

  next(): Flight {
    if (!this.canAdvance) throw new Error("次のステージには進めません");
    return new Flight(this.#game, this.#definition, this.#progress.next(this.frame?.state));
  }

  retry(): Flight {
    return new Flight(this.#game, this.#definition, this.#progress);
  }

  /** 元の結果は残し、別の session で直前のプレイを再生する。 */
  replay(): Flight {
    if (!this.frame || this.frame.state.status === "playing" || this.replaying) {
      throw new Error("未完了のプレイは再生できません");
    }
    const record = stageRecording(this.#seed, unwrap(this.#session.serialize()), this.#record);
    const playback = this.retry();
    playback.#playback = { session: unwrap(this.#game.createReplayPlayback(record)), inputs: record.inputs };
    return playback;
  }

  advance(input: InputFrame): GameFrame {
    const frame = this.#playback ? unwrap(this.#playback.session.tick()) : unwrap(this.#session.tick(input));
    if (!this.#playback) this.#record.push(recordInput(input));
    this.focus = (this.#playback?.inputs[this.tick] ?? input).held.includes("focus");
    this.frame = frame;
    this.tick++;
    for (const event of frame.events) {
      if (event.type === "entityDestroyed" && event.entityKind === "enemy") this.kills++;
    }
    const encounter = frame.state.features?.boss;
    const boss = encounter?.status === "active"
      ? frame.state.entities.find((e) => e.id === encounter.entityId)
      : undefined;
    this.bossHp = boss?.kind === "enemy" ? boss.hp ?? this.bossMax : 0;
    return frame;
  }
}
