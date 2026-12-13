import type { PathSegmentDefinition, PatternId } from "../../content/types.ts";
import type { PatternHistory } from "../../extension/feature-module.ts";
import type { EnemyBulletRuntimeEntity } from "../../entities/enemy-bullet/model.ts";
import type { EnemyRuntimeEntity } from "../../entities/enemy/model.ts";
import type { Vector2 } from "../../entities/model-common.ts";
import { isSameRestorePosition } from "../../entities/restore-common.ts";
import type { PatternFireBullet, PatternFireCommand, PatternProgram } from "../../patterns/pattern-program.ts";
import { patternRunnerIdOfEnemy } from "../../patterns/pattern-runner.ts";
import type { EnemyPatternRunner, PatternRunnerState } from "../../patterns/pattern-runner.ts";
import {
  countPatternBulletsThrough,
  createPatternSchedule,
  patternRunAt,
  patternRunnerStateAt,
} from "../../patterns/pattern-schedule.ts";
import { adjustedSpeed } from "../../patterns/pattern-modifiers.ts";
import type { PatternModifiers } from "../../shared/pattern-modifiers.ts";
import type { PatternSchedule } from "../../patterns/pattern-schedule.ts";
import { coreError, okResult } from "../../result.ts";
import type { CoreResult } from "../../result.ts";
import { compareUtf8Lexicographic } from "../../shared/utf8-order.ts";
import { angleStepsOfVector } from "../../simulation/deterministic-trig.ts";
import { isOutsideEnemyCleanupBounds } from "../../simulation/enemy-path-system.ts";
import { resolvePatternBulletVelocity } from "../../simulation/enemy-pattern-system.ts";
import { resolvePathRunnerAt } from "../../simulation/path-runner.ts";

/**
 * `steps` を持つ pattern で enemy を spawn した処理済み timeline step。restore が pattern の発射を spawn から求め直すのに使う。
 *
 * 位置は常に spawnTick 基準。発射だけは pattern を開始するたびに elapsed tick を 0 に戻す。
 * 最後に発射できるのは次の形態への遷移、退場、撃破、または保存直前のうち最も早い tick。
 */
export type RestorePatternFireSource = Readonly<{
  spawnIndex: number;
  spawnTick: number;
  spawnPosition: Vector2;
  segments: readonly PathSegmentDefinition[];
  patternId: PatternId;
  patternTick: number;
  schedule: PatternSchedule;
  modifiers?: PatternModifiers;
  lastFireElapsedTicks: number;
}>;

/** pattern が撃った弾と一致した生成 tick と、同じ tick の敵弾の中での採番順（`[1, spawn index, 命令順, fan 順]`）。 */
export type RestorePatternBulletMatch = Readonly<{
  fireTick: number;
  allocationOrder: readonly number[];
}>;

/** 検証済みの shape を持つ `patternRunnerStates` の 1 件。 */
export type RestorePatternRunnerStateInput = Readonly<{
  runnerId: string;
  patternId: string;
  state: PatternRunnerState;
}>;

/** program ごとの時刻表。program は load した content が持つ不変の値なので、同じ program の spawn で共有する。 */
const schedulesByProgram = new WeakMap<PatternProgram, Map<number, PatternSchedule>>();

/** 倍率は保存データごとに異なる。直近の時刻表だけを共有し、ロード済みの program に全履歴を残さない。 */
function scheduleOf(program: PatternProgram, frequency = 1): PatternSchedule {
  let schedules = schedulesByProgram.get(program);
  if (!schedules) {
    schedules = new Map();
    schedulesByProgram.set(program, schedules);
  }
  const existing = schedules.get(frequency);
  if (existing) {
    return existing;
  }
  const schedule = createPatternSchedule(program, frequency);
  if (schedules.size >= 16) {
    schedules.delete(schedules.keys().next().value!);
  }
  schedules.set(frequency, schedule);
  return schedule;
}

/** 処理済み timeline step の spawn から、pattern の発射を求め直す source を作る。 */
export function createRestorePatternFireSources(
  spawn: Readonly<{ spawnIndex: number; spawnTick: number; spawnPosition: Vector2 }>,
  initialPattern: PatternId,
  programs: ReadonlyMap<string, PatternProgram>,
  segments: readonly PathSegmentDefinition[],
  expectedTick: number,
  modifiers: PatternModifiers | undefined,
  history: PatternHistory | null,
): CoreResult<readonly RestorePatternFireSource[]> {
  const exitTick = spawn.spawnTick + resolveLastAliveElapsedTicks(spawn.spawnPosition, segments);
  if (history && (history.escaped ? history.endTick !== exitTick : (history.endTick ?? expectedTick - 1) >= exitTick)) {
    return coreError("state.invalidShape", "Pattern history does not match the enemy's departure");
  }
  const sources: RestorePatternFireSource[] = [];
  let patternTick = spawn.spawnTick;
  let patternId = initialPattern;
  const changes = history?.changes ?? [];
  for (let index = 0; index <= changes.length; index++) {
    const change = changes[index];
    const program = programs.get(patternId);
    if (program) {
      const lastTick = change?.tick ?? history?.endTick ?? Math.min(expectedTick - 1, exitTick);
      sources.push(Object.freeze({
        ...spawn, segments, patternId, patternTick, modifiers,
        schedule: scheduleOf(program, modifiers?.frequency),
        lastFireElapsedTicks: lastTick - patternTick,
      }));
    }
    if (change) {
      // ダメージを受けた tick の発射は旧形態。次の tick の runner が初期状態から始まる。
      patternTick = change.tick + 1;
      patternId = change.pattern;
    }
  }
  return okResult(sources);
}

/** enemy が撃破されずにいた場合に、source の pattern が撃つ弾数の上限を返す。`nextEntityId` の到達可能性に使う。 */
export function countRestorePatternBullets(source: RestorePatternFireSource): number {
  return source.lastFireElapsedTicks < 0 ? 0 : countPatternBulletsThrough(source.schedule, source.lastFireElapsedTicks);
}

/**
 * active enemyBullet が、処理済み spawn の pattern がその生成 tick に撃った弾のどれかと一致すれば、その弾を割り当てて生成 tick と
 * 採番順を返す。
 *
 * 生成 tick は `expectedTick - ageTicks`、生成位置はその tick の移動前の enemy 位置（spawn 位置から path を進めた位置）。同じ tick の
 * 採番は fireOnSpawn の後、enemy の spawn 順、命令順、命令の中の弾の順（向き、速さの順）になる。敵弾は entity id の昇順に来るので、
 * 同じ enemy と生成 tick の弾は、前に割り当てた弾より後ろの位置のうち一致する最初の位置へ割り当てる（`lastMatchedPositions`）。
 * 自機狙いの弾は向きを確かめられないため、途中の弾が消えていても速さだけで早い位置を取り違えないように、この順序で決める。
 */
export function takeRestorePatternBullet(
  sources: readonly RestorePatternFireSource[],
  lastMatchedPositions: Map<string, number>,
  bullet: EnemyBulletRuntimeEntity,
  expectedTick: number,
): RestorePatternBulletMatch | null {
  const fireTick = expectedTick - bullet.ageTicks;
  for (const source of sources) {
    const elapsedTicks = fireTick - source.patternTick;
    if (elapsedTicks < 0 || elapsedTicks > source.lastFireElapsedTicks) {
      continue;
    }
    const run = patternRunAt(source.schedule, elapsedTicks);
    if (!run || run.bulletCount === 0) {
      continue;
    }
    const origin = resolvePathRunnerAt(source.spawnPosition, source.segments, fireTick - source.spawnTick).position;
    if (!isSameRestorePosition(origin, bullet.spawnPosition)) {
      continue;
    }
    const groupKey = `${source.spawnIndex}:${fireTick}`;
    const lastMatched = lastMatchedPositions.get(groupKey) ?? -1;
    let position = -1;
    for (const [fireIndex, fire] of run.fires.entries()) {
      for (const [bulletIndex, planned] of fire.bullets.entries()) {
        position += 1;
        if (position <= lastMatched || fire.bullet !== bullet.definitionId
          || !isPatternBulletVelocity(fire, planned, bullet.velocity, source.modifiers)) {
          continue;
        }
        lastMatchedPositions.set(groupKey, position);
        return Object.freeze({
          fireTick,
          allocationOrder: Object.freeze([1, source.spawnIndex, fireIndex, bulletIndex]),
        });
      }
    }
  }
  return null;
}

/**
 * `patternRunnerStates` が、`steps` を持つ pattern で動く active enemy ごとに 1 つずつあり、現在の形態の開始 tick から `expectedTick` まで
 * 進めた runner と一致することを検証して、enemy id 順の runner を返す。
 */
export function validateRestorePatternRunners(
  runnerStates: readonly RestorePatternRunnerStateInput[],
  enemies: readonly Readonly<{ enemy: EnemyRuntimeEntity; spawnIndex: number; spawnTick: number }>[],
  sourcesBySpawnIndex: ReadonlyMap<number, RestorePatternFireSource>,
  expectedTick: number,
): CoreResult<readonly EnemyPatternRunner[]> {
  const expected = enemies.flatMap(({ enemy, spawnIndex }) => {
    const source = sourcesBySpawnIndex.get(spawnIndex);
    return source
      ? [{
        runnerId: patternRunnerIdOfEnemy(enemy.id),
        runner: Object.freeze({
          enemyId: enemy.id,
          patternId: source.patternId,
          state: patternRunnerStateAt(source.schedule, expectedTick - source.patternTick),
        }),
      }]
      : [];
  }).sort((left, right) => compareUtf8Lexicographic(left.runnerId, right.runnerId));
  if (expected.length !== runnerStates.length) {
    return coreError("state.invalidShape", "state.patternRunnerStates must contain one runner for each enemy running pattern steps");
  }
  for (const [index, { runnerId, runner }] of expected.entries()) {
    const actual = runnerStates[index]!;
    if (
      actual.runnerId !== runnerId
      || actual.patternId !== runner.patternId
      || actual.state.cursor !== runner.state.cursor
      || actual.state.waitRemaining !== runner.state.waitRemaining
    ) {
      return coreError("state.invalidShape", "pattern runner state must match its enemy's pattern progress from spawn");
    }
  }

  return okResult(Object.freeze(expected.map(({ runner }) => runner).sort((left, right) => left.enemyId - right.enemyId)));
}

/** path を終えて cleanup される enemy が生きている最後の経過 tick を返す。cleanup されない enemy は無限大。 */
function resolveLastAliveElapsedTicks(spawnPosition: Vector2, segments: readonly PathSegmentDefinition[]): number {
  const pathTicks = segments.reduce((total, segment) => total + segment.duration, 0);
  const end = resolvePathRunnerAt(spawnPosition, segments, pathTicks);
  // path を終えた tick の update lifetime で取り除かれる。segment のない path の enemy は spawn tick に取り除かれる。
  return isOutsideEnemyCleanupBounds(end.position) ? Math.max(pathTicks, 1) - 1 : Number.POSITIVE_INFINITY;
}

/**
 * 弾の速度が発射命令と fan の何発目かから作れる値かを返す。
 *
 * 固定角度の弾は速度が完全に決まる。`aim: player` の基準の向きは発射した tick の自機の位置で決まり、自機の位置は入力の履歴による
 * ため、表のどれかの向きに speed を掛けた速度であることだけを確かめる。
 */
function isPatternBulletVelocity(
  fire: PatternFireCommand, planned: PatternFireBullet, velocity: Vector2, modifiers?: PatternModifiers,
): boolean {
  const speed = adjustedSpeed(planned.speed, modifiers);
  if (fire.direction.kind === "angle") {
    return isSameRestorePosition(resolvePatternBulletVelocity(fire.direction.angleSteps + planned.offsetSteps, speed), velocity);
  }
  const steps = angleStepsOfVector(velocity);
  return [steps - 1, steps, steps + 1].some((candidate) => (
    isSameRestorePosition(resolvePatternBulletVelocity(candidate, speed), velocity)
  ));
}
