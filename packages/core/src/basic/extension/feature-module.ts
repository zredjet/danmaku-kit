import { KNOWN_ENABLED_FEATURES } from "../content/types.ts";
import type { Difficulty, EnabledFeature, EnemyId, GameDefinition, PatternId, PlayerDefinition, StageDefinition } from "../content/types.ts";
import type { ReadonlyEntityState, RuntimeEntityState } from "../entities/runtime-entity.ts";
import type { GameEvent } from "../events/game-event.ts";
import type { PatternModifiers, SpawnModifiers } from "../shared/pattern-modifiers.ts";
import type { CoreResult } from "../result.ts";
import type { SerializedJsonValue } from "../serialization/types.ts";
import type { ReadonlyFeatureFrameState } from "./feature-frame.ts";
import { deepFreezeClone, deepFreezePlainData } from "../shared/immutable.ts";

/**
 * tick の中で feature の system を実行する位置（design 7.1）。
 *
 * `defense` は timeline 前、`spawn` は移動前、`beforePlayerHit` は移動と寿命の処理後、無敵でない自機の被弾判定直前、
 * `scoring` は basic の scoring の後、`afterScoring` は加点が確定した直後。同じ位置の system は canonical feature order で実行する。
 */
export const FEATURE_TICK_SLOTS = Object.freeze(["defense", "spawn", "beforePlayerHit", "scoring", "afterScoring"] as const);
export type FeatureTickSlot = (typeof FEATURE_TICK_SLOTS)[number];

/** stage の文脈（base）。Core は feature ごとに、その feature が load 時に作った `content` を足して hook に渡す。 */
export type FeatureStageBase = Readonly<{
  definition: GameDefinition;
  stage: StageDefinition;
  player: PlayerDefinition;
  difficulty: Difficulty;
}>;

/** feature の state を作るときと restore するときに渡す stage の文脈。`content` は feature の `loadContent()` が作った値。 */
export type FeatureStageContext<Content> = FeatureStageBase & Readonly<{ content: Content }>;

/** この tick に撃破された enemy（collision resolution の順）。位置は撃破された tick の移動の後の位置。 */
export type FeatureDefeatedEnemy = Readonly<{
  id: number;
  definitionId: EnemyId;
  position: Readonly<{ x: number; y: number }>;
}>;

/**
 * feature が出せる gameplay event。basic の event（stage の終了、`tickAdvanced`、enemy の score など）は出せない。event の `tick` は
 * 文脈の `tick` と同じにする（違えば stage session は fatal になる）。
 */
export type FeatureGameEvent = Extract<
  GameEvent,
  | { type: "playerGrazed" | "pickupsSpawnedBatch" | "pickupCollected" | "bombUsed" | "affinitySwitched" | "rankChanged" }
  | { type: "bulletsCleared" | "bulletsAbsorbed" }
  | { type: "bossWarning" | "bossAppeared" | "bossPhaseChanged" | "bossDefeated" | "bossEscaped" }
  | { type: "scoreChanged"; reason: "pickupCollected" | "bombClear" }
>;

/** 防御入力と、その tick だけ有効な衝突処理への指示。関数を保存状態に含めない。 */
export type FeatureDefenseContext<Content> = FeatureStageContext<Content> & Readonly<{
  tick: number;
  pressed: readonly string[];
  emitEvent(event: FeatureGameEvent): void;
  protectPlayer(): void;
  useBomb(options: Readonly<{ clearBullets: boolean; damage: number }>): void;
  setAffinity(options: Readonly<{
    absorbs(bulletAffinity: string): boolean;
    shotMultiplier(enemyAffinity: string): number;
  }>): void;
}>;

/** 得点と残機が確定した後に処理する。spawn の id は同 tick に撃破された敵も含む。 */
export type FeatureAfterScoringContext<Content> = FeatureStageContext<Content> & Readonly<{
  tick: number;
  scoreGain: number;
  playerHit: boolean;
  bombUsed: boolean;
  spawnedEnemyIds: readonly number[];
  emitEvent(event: FeatureGameEvent): void;
}>;

/** 自機の被弾判定と同じ grid から得る候補。判定半径を広げて問い合わせ、距離で絞り込む。 */
export type FeatureBeforePlayerHitContext<Content> = FeatureStageContext<Content> & Readonly<{
  tick: number;
  queryEnemyBullets(radius: number): readonly Readonly<{ id: number; collisionRadius: number; distanceSquared: number }>[];
  emitEvent(event: FeatureGameEvent): void;
}>;

/**
 * feature の system に渡す 1 tick の文脈（`spawn` と `scoring` の共通部分）。
 *
 * `entities` は basic の entity（`spawn` では spawn の後、`scoring` では collision resolution の後で cleanup の前、id の順）。entity id は
 * basic と同じ allocator から採番し、event は basic の event に続けて frame の event の順に並ぶ。
 */
export type FeatureTickContext<Content> = FeatureStageContext<Content> & Readonly<{
  tick: number;
  entities: readonly ReadonlyEntityState[];
  /** `count` 個の entity id を採番する。足りなければ何も採番せずに error を返す。 */
  allocateEntityIds(count: number): CoreResult<readonly number[]>;
  emitEvent(event: FeatureGameEvent): void;
}>;

/**
 * `scoring` の system に渡す文脈。`defeatedEnemies` はこの tick に撃破された enemy で、score は basic の scoring の後に足す（design 7.1
 * の scoring より前の `spawn` では score を足せない）。
 */
export type FeatureScoringContext<Content> = FeatureTickContext<Content> & Readonly<{
  defeatedEnemies: readonly FeatureDefeatedEnemy[];
  clearedBulletCount?: number;
  /** score に `delta`（0 以上の safe integer）を足し、足した後の合計を返す。不正な `delta` は stage session を fatal にする。 */
  addScore(delta: number): number;
  /** この tick の発射を終えた敵に、次の tick から新しい pattern を割り当てる。 */
  restartPattern(entityId: number, patternId: PatternId): void;
}>;

/** 発射元は同一のまま、runner を切り替えた tick と終了 tick を復元の時刻表へ渡す。 */
export type PatternHistory = Readonly<{
  spawnIndex: number;
  entityId: number;
  changes: readonly Readonly<{ tick: number; pattern: PatternId }>[];
  endTick: number | null;
  escaped: boolean;
}>;

/**
 * restore で feature の state を作るときの文脈。`expectedTick` は snapshot が次に受け付ける tick、`nextEntityId` は snapshot の次に
 * 採番する id、`entityAllocationTicks` は生存中の basic entity と履歴に残る敵の id と、その id を採番した tick（自機は開始前の -1）。
 * feature が同じ tick に採番した id は、その tick の basic の採番の後に来る。
 */
export type FeatureRestoreContext<Content> = FeatureStageContext<Content> & Readonly<{
  expectedTick: number;
  nextEntityId: number;
  entityAllocationTicks: ReadonlyMap<number, number>;
  /** 検証済みの basic entity と、処理済みの timeline から撃てる敵弾数の上限。 */
  activeEntities: readonly RuntimeEntityState[];
  maxEnemyBulletSpawns: number;
  score?: number;
  /** 直前の tick に防御により被弾判定を行わなかったか。 */
  protectedLastTick?: boolean;
  bombUses?: number;
  lastBombTick?: number | null;
}>;

/** restore の allocation envelope を見積もるときの文脈。 */
export type FeatureAllocationContext<Content> = FeatureStageContext<Content> & Readonly<{ expectedTick: number }>;

/** frame に feature の state を出すときの文脈。`tick` はその frame の tick。 */
export type FeatureFrameContext<Content> = FeatureStageContext<Content> & Readonly<{ tick: number }>;

/** 1 tick の決まった位置で feature の state を進める。error を返すと stage session は fatal になる。 */
export type FeatureSystem<State, Context> = (state: State, context: Context) => CoreResult<State>;

/** tick の位置ごとの system。 */
export type FeatureSystems<State, Content> = Readonly<{
  defense?: FeatureSystem<State, FeatureDefenseContext<Content>>;
  spawn?: FeatureSystem<State, FeatureTickContext<Content>>;
  beforePlayerHit?: FeatureSystem<State, FeatureBeforePlayerHitContext<Content>>;
  scoring?: FeatureSystem<State, FeatureScoringContext<Content>>;
  afterScoring?: FeatureSystem<State, FeatureAfterScoringContext<Content>>;
}>;

/**
 * optional feature が basic core に差し込む処理（design 20）。
 *
 * Core は `enabledFeatures` にある feature の module を canonical feature order（`KNOWN_ENABLED_FEATURES`）で呼ぶ。feature の state は
 * JSON 互換の plain data とし（実行時の状態を持たない feature は `null`）、Core は committed state に有効な feature ごとに必ず 1 つ持って
 * freeze する。hook が返した state が plain data でなければ、startStage と tick は `stageSession.fatal`、restore は
 * `state.invalidShape` にする。serialize は `SerializedEnabledFeatureState`、state hash は feature state として canonical encoding に入れる。
 * `Content` は load 時に 1 度だけ作る feature の content（id の索引など）で、Core は読まずに hook の文脈へ渡す。hook は変更しない。
 */
export type FeatureModule<State extends SerializedJsonValue, Content> = Readonly<{
  feature: EnabledFeature;
  /** serialize する state の version（正の safe integer）。restore は同じ version の state だけを受け付ける。 */
  stateVersion: number;
  /**
   * basic の検証に通った definition を feature の規則で検証し、stage と tick が使う feature の content を作る。error を返せば load は
   * 失敗し、成功の warning は load の warning に足す。
   */
  loadContent(definition: GameDefinition): CoreResult<Content>;
  /** `startStage()` で feature の state の初期値を作る。 */
  createInitialState(context: FeatureStageContext<Content>): State;
  /** tick の位置ごとの system。 */
  systems: FeatureSystems<State, Content>;
  /** 出現時に確定する補正。restore は entity と発射時刻の検証前に履歴の形と範囲を検査する。 */
  patternModifiers?(state: State, context: FeatureStageContext<Content>, enemyId: number): PatternModifiers;
  restoreModifiers?(payload: SerializedJsonValue, context: FeatureAllocationContext<Content>): CoreResult<readonly SpawnModifiers[]>;
  restorePatternHistory?(payload: SerializedJsonValue, context: FeatureAllocationContext<Content>): CoreResult<PatternHistory | null>;
  /** 後続の feature が復元時に必要とする、検証済みの防御履歴。 */
  defenseHistory?(state: State, context: FeatureAllocationContext<Content>): Readonly<{
    protectedLastTick: boolean; bombUses: number; lastBombTick: number | null;
  }>;
  /** public serialize の payload。 */
  serializeState(state: State): SerializedJsonValue;
  /** state hash に入れる値。serialize と契約が異なるため、本文が同じでも別に持つ。 */
  hashState(state: State): SerializedJsonValue;
  /**
   * JSON の形を検証済みの payload から state を作る。payload の形と、spawn から `expectedTick` までに到達できる state であることを
   * 検証し、受け付けない state は `state.invalidShape` などの error にする。
   */
  restoreState(payload: SerializedJsonValue, context: FeatureRestoreContext<Content>): CoreResult<State>;
  /**
   * spawn から `expectedTick` までに feature が採番し得る entity id の数の上限。restore は basic の上限に足して `nextEntityId` を
   * 検証する。entity を持たない feature は省略する（0）。
   */
  maxAllocations?(context: FeatureAllocationContext<Content>): number;
  /** frame の `state.features` に出す値。出さない feature は省略する。 */
  projectFrameState?(state: State, context: FeatureFrameContext<Content>): ReadonlyFeatureFrameState;
  /**
   * timeline を処理し終えて enemy がいなくなっても、feature の entity が残っている間は stage を clear にしない（pickup が回収か cleanup
   * されるまで待つ）。gameOver は待たない。restore も同じ規則で stage の状態を検証する。
   */
  holdsStageClear?(state: State): boolean;
  /** ボスの退場など、自機の残機とは別の失敗条件。 */
  forcesGameOver?(state: State): boolean;
}>;

/** state と content の型を消した feature module。Core の中ではこの形で持つ。 */
export type AnyFeatureModule = FeatureModule<SerializedJsonValue, unknown>;

/** load した有効な feature。module と、その module が load 時に作った content。 */
export type LoadedFeature = Readonly<{ module: AnyFeatureModule; content: unknown }>;

const FEATURE_MODULE: unique symbol = Symbol("danmaku-kit.core.featureModule");
const MODULE_FUNCTIONS = Object.freeze(["loadContent", "createInitialState", "serializeState", "hashState", "restoreState"] as const);
/** `defineFeature()` が作った feature。symbol を取り出して作った偽の feature を受け付けないために使う。 */
const definedFeatures = new WeakSet<object>();

/**
 * `createDanmakuCore()` に渡す feature。feature の package entry が `defineFeature()` で作り、module の中身は Core だけが読む。
 */
export type DanmakuCoreFeature = Readonly<{
  feature: EnabledFeature;
  readonly [FEATURE_MODULE]: AnyFeatureModule;
}>;

/**
 * feature module を `createDanmakuCore()` に渡せる形にする。feature の package entry だけが使う。
 *
 * 既知でない feature、正の safe integer でない `stateVersion`、関数でない hook は feature の実装の誤りなので TypeError を投げる。
 */
export function defineFeature<State extends SerializedJsonValue, Content>(module: FeatureModule<State, Content>): DanmakuCoreFeature {
  if (!KNOWN_ENABLED_FEATURES.includes(module.feature)) {
    throw new TypeError(`Unknown optional feature module: ${String(module.feature)}`);
  }
  if (!Number.isSafeInteger(module.stateVersion) || module.stateVersion < 1) {
    throw new TypeError(`Feature module stateVersion must be a positive safe integer: ${module.feature}`);
  }
  for (const name of MODULE_FUNCTIONS) {
    if (typeof module[name] !== "function") {
      throw new TypeError(`Feature module ${name} must be a function: ${module.feature}`);
    }
  }
  for (const name of [
    "maxAllocations", "projectFrameState", "holdsStageClear", "patternModifiers", "restoreModifiers", "defenseHistory",
    "restorePatternHistory", "forcesGameOver",
  ] as const) {
    if (module[name] !== undefined && typeof module[name] !== "function") {
      throw new TypeError(`Feature module ${name} must be a function: ${module.feature}`);
    }
  }
  const systems = Object.entries(module.systems ?? {});
  if (systems.some(([slot, system]) => !(FEATURE_TICK_SLOTS as readonly string[]).includes(slot) || typeof system !== "function")) {
    throw new TypeError(`Feature module systems must be functions keyed by ${FEATURE_TICK_SLOTS.join(" or ")}: ${module.feature}`);
  }
  const feature = Object.freeze({
    feature: module.feature,
    [FEATURE_MODULE]: Object.freeze({ ...module, systems: Object.freeze(Object.fromEntries(systems)) }) as unknown as AnyFeatureModule,
  });
  definedFeatures.add(feature);
  return feature;
}

/**
 * `createDanmakuCore()` に渡された feature を canonical feature order の module にする。
 *
 * 配列でない値、`defineFeature()` で作っていない値、同じ feature の重複は host の組み立ての誤りなので TypeError を投げる。
 */
export function resolveFeatureModules(features: unknown): readonly AnyFeatureModule[] {
  if (!Array.isArray(features)) {
    throw new TypeError("DanmakuCoreOptions.features must be an array");
  }
  const modules = new Map<EnabledFeature, AnyFeatureModule>();
  for (const feature of features) {
    if (typeof feature !== "object" || feature === null || !definedFeatures.has(feature)) {
      throw new TypeError("DanmakuCoreOptions.features must contain features made by defineFeature()");
    }
    const module = (feature as DanmakuCoreFeature)[FEATURE_MODULE];
    if (modules.has(module.feature)) {
      throw new TypeError(`Duplicate optional feature module: ${module.feature}`);
    }
    modules.set(module.feature, module);
  }
  return Object.freeze(KNOWN_ENABLED_FEATURES.flatMap((feature) => {
    const module = modules.get(feature);
    return module ? [module] : [];
  }));
}

/**
 * feature module が返した state を JSON 互換の plain data として clone / freeze する。plain data でない値（非有限数、`undefined`、
 * Map、cycle など）は undefined を返す。
 */
export function freezeFeatureState(value: unknown): SerializedJsonValue | undefined {
  if (value === null) {
    return null;
  }
  // deepFreezePlainData() は plain data かどうかの検査にだけ使い、committed state と同じ通常の object に clone する。
  return deepFreezePlainData(value) === null ? undefined : deepFreezeClone(value as SerializedJsonValue);
}

/** 登録された module のうち、definition の `enabledFeatures` にある feature の module（canonical feature order）。 */
export function selectEnabledFeatureModules(
  modules: readonly AnyFeatureModule[],
  enabledFeatures: readonly EnabledFeature[],
): readonly AnyFeatureModule[] {
  return Object.freeze(modules.filter((module) => enabledFeatures.includes(module.feature)));
}

/** timeline を処理し終えて enemy がいなくなっても stage の clear を待たせる feature の entity が残っているか。 */
export function featuresHoldStageClear(
  featureStates: readonly Readonly<{ state: SerializedJsonValue }>[],
  features: readonly LoadedFeature[],
): boolean {
  return features.some(({ module }, index) => module.holdsStageClear?.(featureStates[index]!.state) ?? false);
}

export function featuresForceGameOver(
  featureStates: readonly Readonly<{ state: SerializedJsonValue }>[],
  features: readonly LoadedFeature[],
): boolean {
  return features.some(({ module }, index) => module.forcesGameOver?.(featureStates[index]!.state) ?? false);
}
