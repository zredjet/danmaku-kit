import type {
  CoreResult, GameDefinition, GameFrame, InputFrame, LoadedGame, ReplaySession, StageSession,
} from "@danmaku-kit/core";

export const sectors = [
  { id: "stage.01_orbit", art: "orbit", name: "衛星軌道", title: "LOW ORBIT", boss: "enemy.warden", color: "#62faff" },
  { id: "stage.02_reentry", art: "reentry", name: "地球降下", title: "REENTRY", boss: "enemy.seraph", color: "#ff986a" },
  { id: "stage.03_core", art: "facility", name: "地下炉心施設", title: "REACTOR", boss: "enemy.citadel", color: "#72ffb4" },
] as const;
export type Sector = typeof sectors[number];
export type Route = "campaign" | "practice";

export function unwrap<T>(result: CoreResult<T>): T {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join("\n"));
  return result.value;
}

/** 1 面 = 1 Core session。スコアを確定するのは、クリア後に次の面へ進むときだけ。 */
export class Flight {
  readonly sector: Sector;
  readonly bossTick: number;
  readonly bossMax: number;
  readonly #game: LoadedGame;
  readonly #definition: GameDefinition;
  readonly #session: StageSession;
  readonly #seed: string;
  #record: InputFrame[] = [];
  readonly index: number;
  readonly route: Route;
  readonly carried: number;
  #playback?: ReplaySession;
  frame?: GameFrame;
  bossHp = 0;
  focus = false;
  kills = 0;
  tick = 0;

  constructor(game: LoadedGame, definition: GameDefinition, route: Route, index = 0, carried = 0) {
    this.#game = game;
    this.#definition = definition;
    this.sector = sectors[index]!;
    this.index = index;
    this.route = route;
    this.carried = carried;
    const stage = definition.content.stages.find((s) => s.id === this.sector.id)!;
    this.bossTick = stage.timeline.find((step) => step.action.enemy === this.sector.boss)!.tick;
    this.bossMax = definition.content.enemies.find((e) => e.id === this.sector.boss)!.hp;
    this.#seed = "orbitfall/" + stage.id;
    this.#session = unwrap(game.startStage({ stageId: stage.id, difficulty: "normal", seed: this.#seed }));
  }

  get replaying(): boolean { return !!this.#playback; }
  get score(): number { return this.carried + (this.frame?.state.score ?? 0); }
  get cleared(): boolean { return this.frame?.state.status === "stageCleared"; }
  get canAdvance(): boolean {
    return this.cleared && this.route === "campaign" && this.index < sectors.length - 1;
  }

  next(): Flight {
    if (!this.canAdvance) throw new Error("次のステージには進めません");
    return new Flight(this.#game, this.#definition, this.route, this.index + 1, this.score);
  }

  retry(): Flight {
    return new Flight(this.#game, this.#definition, this.route, this.index, this.carried);
  }

  /** 元の結果は残し、別の session で直前のプレイを再生する。 */
  replay(): Flight {
    if (!this.frame || this.frame.state.status === "playing" || this.replaying) {
      throw new Error("未完了のプレイは再生できません");
    }
    const { coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId, enabledFeatures }
      = unwrap(this.#session.serialize());
    const playback = this.retry();
    playback.#playback = unwrap(this.#game.createReplayPlayback({
      metadata: {
        coreVersion, schemaVersion, contentVersion, inputFormatVersion, stageId, difficulty, playerId,
        enabledFeatures, seed: this.#seed,
      },
      inputs: this.#record,
    }));
    playback.#record = this.#record;
    return playback;
  }

  advance(input: InputFrame): GameFrame {
    const frame = this.#playback ? unwrap(this.#playback.tick()) : unwrap(this.#session.tick(input));
    if (!this.#playback) this.#record.push(input);
    this.focus = this.#record[this.tick]!.held.includes("focus");
    this.frame = frame;
    this.tick++;
    let damage = false;
    for (const event of frame.events) {
      if (event.type === "entityDestroyed" && event.entityKind === "enemy") this.kills++;
      if (event.type === "bombUsed" || (event.type === "entityDestroyed" && event.entityKind === "playerShot")) {
        damage = true;
      }
    }
    // 公開 frame は HP を含まないため、登場時とダメージがあり得る tick だけ snapshot を読む。
    if (frame.tick === this.bossTick || (this.bossHp && damage)) {
      const saved = unwrap((this.#playback ?? this.#session).serialize());
      const boss = saved.state.runtimeEntities.find((e) => e.kind === "enemy" && e.definitionId === this.sector.boss);
      this.bossHp = boss?.kind === "enemy" ? boss.hp : 0;
    }
    return frame;
  }
}
