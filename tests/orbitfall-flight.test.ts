import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createDanmakuCore, type InputFrame, type LoadedGame } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { loadValidatedGameDefinition } from "@danmaku-kit/validate-content";
import { Effects } from "../apps/orbitfall/src/runtime/effects.ts";
import { Flight, sectors, unwrap } from "../apps/orbitfall/src/runtime/flight.ts";
import { effectSheetTicks, resolveEffectSheets } from "../apps/sample-title/src/runtime/assets/effect-sheet.ts";
import { createOrbitfallPilot } from "./fixtures/orbitfall-inputs.ts";

const pack = await loadValidatedGameDefinition({
  gameDefinitionPath: fileURLToPath(new URL("../apps/orbitfall/config/game-definition.yaml", import.meta.url)),
  contentRoot: fileURLToPath(new URL("../apps/orbitfall/content", import.meta.url)),
});
assert.ok(pack.ok, JSON.stringify(pack.runResult.output));
const { definition } = pack;
const sheets = resolveEffectSheets(pack.assetManifest);
const game = unwrap(createDanmakuCore({ features: [bombFeature, grazeFeature, bossFeature] }).load(definition));
const shotDamage = definition.content.playerShots[0]!.damage;
const bombDamage = definition.content.features!.bombs![0]!.effects.find((effect) => effect.type === "damageEnemies")!.damage;

test("birth and destruction in one tick still give FX and sound their own impact", () => {
  for (const end of [18, 90]) {
    const flight = new Flight(game, definition, "practice");
    const fx = new Effects(sheets);
    const cues: string[] = [];
    for (let tick = 0; tick <= end; tick++) {
      const frame = flight.advance({
        tick, axes: { moveX: 0, moveY: end === 90 && tick < 65 ? -1 : 0 },
        held: end === 90 ? ["shot"] : [], pressed: end === 18 && tick === end ? ["bomb"] : [], released: [],
      });
      fx.update();
      cues.length = 0;
      fx.collect(flight, frame, (cue) => cues.push(cue));
    }
    const key = end === 18 ? "burst" : "hit";
    const kind = end === 18 ? "enemy" : "playerShot";
    const events = flight.frame!.events;
    const destroyed = events.find((e) => e.type === "entityDestroyed" && e.entityKind === kind);
    assert.ok(destroyed?.type === "entityDestroyed" && destroyed.entityKind !== "enemyBullet");
    assert.ok(events.some((e) => e.type === "entitySpawned" ? e.entityId === destroyed.entityId
      : e.type === "playerShotsSpawnedBatch" && e.shots.some((s) => s.entityId === destroyed.entityId)));
    assert.equal(destroyed.definitionId, end === 18 ? "enemy.dart" : "playerShot.pulse");
    assert.ok(destroyed.position && Object.isFrozen(destroyed.position));
    const fresh = fx.items.filter((item) => item.key === key && item.age === 0);
    assert.equal(fresh.length, 1);
    assert.deepEqual({ x: fresh[0]!.x, y: fresh[0]!.y }, destroyed.position);
    assert.equal(cues.filter((cue) => cue === key).length, 1);
    assert.equal(flight.score, 140);
  }
});

test("a fallback controls the effect lifetime and an omitted sheet leaves its sound intact", () => {
  const flight = new Flight(game, definition, "practice");
  const frame = flight.advance({
    tick: 0, axes: { moveX: 0, moveY: 0 }, held: [], pressed: ["bomb"], released: [],
  });
  const cues: string[] = [];
  const fx = new Effects(resolveEffectSheets(pack.assetManifest, new Map([["fx.bomb", "fx.hit"]])));
  fx.collect(flight, frame, (cue) => cues.push(cue));
  assert.equal(fx.items[0]?.key, "bomb");
  for (let i = 1; i < 8; i++) fx.update();
  assert.equal(fx.items.length, 1);
  fx.update();
  assert.deepEqual(fx.items, []);

  const omitted = new Effects(new Map());
  omitted.collect(flight, frame, (cue) => cues.push(cue));
  assert.deepEqual(omitted.items, []);
  assert.deepEqual(cues, ["bomb", "bomb"]);
});

function fresh(flight: Flight, index: number, carried: number) {
  assert.equal(flight.sector.id, sectors[index]!.id);
  assert.equal(flight.index, index);
  assert.equal(flight.carried, carried);
  assert.equal(flight.score, carried);
  assert.equal(flight.tick, 0);
  assert.equal(flight.bossHp, 0);
  assert.equal(flight.kills, 0);
  assert.equal(flight.frame, undefined);
  assert.equal(flight.canAdvance, false);
}

// 実際の HUD と同じ Flight を使い、敵がボスだけになる区間では発生した命中数から HP を別計算する。
function clear(flight: Flight) {
  const pilot = createOrbitfallPilot(definition);
  const effects = new Effects(sheets);
  const cues = new Set<string>();
  const warnings: number[] = [];
  let expectedHp = 0;
  let kills = 0;
  let grazed = false;
  let bossDamaged = false;
  while (flight.tick < 3600) {
    const tick = flight.tick;
    const input = pilot(tick, flight.frame);
    if (tick === flight.bossTick + 180) input.pressed = ["bomb"];
    const frame = flight.advance(input);
    assert.equal(flight.tick, tick + 1);
    assert.equal(flight.focus, input.held.includes("focus"));
    assert.equal(flight.score, flight.carried + frame.state.score);
    effects.update();
    effects.collect(flight, frame, (cue) => {
      cues.add(cue);
      if (cue === "warning") warnings.push(tick);
    });
    if (tick === 0) {
      assert.equal(frame.state.player.lives, 3);
      assert.equal(frame.state.features?.bombCount, 2);
      assert.equal(frame.state.features?.grazeCount, 0);
      assert.equal(frame.state.score, 0);
    }
    if (tick === flight.bossTick) {
      expectedHp = flight.bossMax;
      assert.ok(expectedHp > 0);
      const appeared = frame.events.find((event) => event.type === "bossAppeared");
      assert.equal(appeared?.enemyId, flight.boss.enemy);
      assert.equal(appeared?.entityId, frame.state.features?.boss?.entityId);
      assert.equal(frame.state.features?.boss?.status, "active");
    }
    for (const event of frame.events) {
      if (event.type === "entityDestroyed") {
        if (event.entityKind === "enemy") kills++;
        if (event.entityKind === "playerShot" && tick >= flight.bossTick) expectedHp -= shotDamage;
      }
      if (event.type === "playerGrazed") {
        assert.ok(effects.graze > 0);
        grazed = true;
      }
      if (event.type === "bombUsed") {
        assert.ok(effects.bomb > 0);
        assert.ok(effects.items.some((item) => item.key === "bomb" && item.age === 0));
        assert.equal(frame.state.features?.bombCount, 1);
        expectedHp -= bombDamage;
      }
    }
    assert.equal(flight.kills, kills);
    assert.equal(flight.bossHp, Math.max(0, expectedHp), `HP at ${flight.sector.id} / ${tick}`);
    if (flight.bossHp > 0 && flight.bossHp < flight.bossMax) bossDamaged = true;
    if (flight.cleared) {
      assert.equal(frame.state.features?.boss?.status, "defeated");
      assert.ok(frame.events.some((event) => event.type === "bossDefeated"));
      assert.equal(flight.bossHp, 0);
      const event = frame.events.find((e) => e.type === "entityDestroyed" && e.entityKind === "enemy");
      assert.ok(event?.type === "entityDestroyed" && event.entityKind === "enemy");
      const position = event.position;
      assert.ok(position);
      const burst = effects.items.find((item) => item.key === "boss");
      assert.ok(burst);
      assert.deepEqual({ x: burst.x, y: burst.y }, position);
      break;
    }
    assert.equal(frame.state.status, "playing");
  }
  assert.ok(flight.cleared);
  assert.ok(bossDamaged);
  assert.ok(grazed);
  assert.deepEqual(warnings, [flight.bossTick - 120]);
  assert.deepEqual(cues, new Set(["shot", "hit", "burst", "warning", "bomb", "boss"]));
  // 終了後は Core を進めず、表示側の時計だけで撃破演出を最後まで消化する。
  const duration = effectSheetTicks(sheets.get("fx.boss")!);
  assert.equal(duration, 50);
  for (let i = 1; i < duration; i++) effects.update();
  assert.ok(effects.items.some((effect) => effect.key === "boss"));
  effects.update();
  assert.deepEqual(effects.items, []);
  assert.equal(effects.bomb, 0);
  assert.equal(effects.graze, 0);
}

function loseAndReplay(flight: Flight) {
  const effects = new Effects(sheets);
  const damage: number[] = [];
  const focused: boolean[] = [];
  while (flight.tick < flight.bossTick) {
    const tick = flight.tick;
    const input: InputFrame = {
      tick, axes: { moveX: 0, moveY: 0 },
      held: tick % 60 < 30 ? ["shot", "focus"] : ["shot"],
      pressed: tick === 90 ? ["bomb"] : [], released: [],
    };
    const frame = flight.advance(input);
    focused.push(input.held.includes("focus"));
    input.held = [];
    input.pressed = [];
    input.axes.moveX = -1;
    effects.update();
    effects.collect(flight, frame, (cue) => {
      if (cue === "damage") damage.push(tick);
    });
    if (frame.events.some(({ type }) => type === "playerHit")) {
      assert.ok(effects.damage > 0);
      assert.ok(effects.items.some((item) => item.key === "burst" && item.age === 0));
    }
    if (frame.state.status === "gameOver") break;
  }
  assert.equal(flight.frame?.state.status, "gameOver");
  assert.equal(flight.frame.state.player.lives, 0);
  assert.equal(flight.frame.state.features?.bombCount, 1);
  assert.equal(damage.length, 3);
  assert.ok(flight.score > flight.carried);
  assert.throws(() => flight.next());

  const replay = flight.replay();
  assert.ok(replay.replaying);
  const final = flight.frame;
  for (let tick = 0; tick < flight.tick; tick++) {
    // 再生中に届いた逆方向の操作やボム入力はゲームに反映しない。
    replay.advance({ tick, axes: { moveX: -1, moveY: 1 }, held: [], pressed: ["bomb"], released: [] });
    assert.equal(replay.focus, focused[tick]);
  }
  assert.deepEqual(replay.frame, { ...final, replayFinished: true });
  assert.equal(replay.kills, flight.kills);
  assert.equal(replay.score, flight.score);
  assert.equal(replay.carried, flight.carried);
  assert.equal(flight.frame, final);
  assert.equal(flight.replaying, false);
  assert.throws(() => replay.replay());
}

test("campaign banks cleared scores only, resets stocks on retry and ends after the third boss", () => {
  let snapshots = 0;
  const monitored: LoadedGame = {
    ...game,
    startStage(options) {
      const result = game.startStage(options);
      if (!result.ok) return result;
      const session = result.value;
      return { ...result, value: {
        tick: (input) => session.tick(input),
        serialize() { snapshots++; return session.serialize(); },
      } };
    },
  };
  const orbit = new Flight(monitored, definition, "campaign");
  fresh(orbit, 0, 0);
  assert.throws(() => orbit.next());
  assert.throws(() => orbit.replay());
  clear(orbit);
  assert.equal(snapshots, 0, "HP display does not serialize a stage");
  assert.ok(orbit.canAdvance);
  const rerun = orbit.replay();
  for (let tick = 0; tick < orbit.tick; tick++) {
    rerun.advance({ tick, axes: { moveX: 0, moveY: 0 }, held: [], pressed: [], released: [] });
  }
  assert.equal(rerun.score, orbit.score);
  assert.equal(rerun.cleared, true);
  assert.equal(rerun.canAdvance, false);
  assert.throws(() => rerun.next());
  assert.ok(orbit.canAdvance);
  const failed = orbit.next();
  fresh(failed, 1, orbit.score);
  loseAndReplay(failed);
  const afterRecording = snapshots;
  const reentry = failed.retry();
  fresh(reentry, 1, orbit.score);
  assert.equal(reentry.route, "campaign");
  clear(reentry);
  assert.ok(reentry.canAdvance);
  const facility = reentry.next();
  fresh(facility, 2, reentry.score);
  clear(facility);
  assert.equal(snapshots, afterRecording);
  assert.equal(facility.score, orbit.frame!.state.score + reentry.frame!.state.score + facility.frame!.state.score);
  assert.equal(facility.canAdvance, false);
  assert.throws(() => facility.next());
  fresh(facility.retry(), 2, reentry.score);
});

test("practice can enter any sector, but a clear returns to the same sector on retry and never unlocks next", () => {
  for (const index of sectors.keys()) fresh(new Flight(game, definition, "practice", index), index, 0);
  const practice = new Flight(game, definition, "practice", 1);
  clear(practice);
  assert.equal(practice.canAdvance, false);
  assert.throws(() => practice.next());
  const retry = practice.retry();
  assert.equal(retry.route, "practice");
  fresh(retry, 1, 0);
});
