import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type GameDefinition } from "@danmaku-kit/core";
import { core, createBossDefinition } from "./test-support/definition.ts";

const definition = createBossDefinition(5);
const stage = definition.content.stages[0]!;
const boss = stage.boss!;
const [opening, middle, final] = boss.phases!;

function errors(value: unknown, timeline = stage.timeline) {
  const result = core.load({
    ...definition,
    content: { ...definition.content, stages: [{ ...stage, timeline, boss: value }] },
  } as GameDefinition);
  assert.ok(!result.ok);
  return result.errors.map(({ code, schemaPath, referrerId }) => [code, schemaPath, referrerId]);
}

test("gates the stage field without registering boss and still accepts ordinary stages", () => {
  for (const host of [createDanmakuCore(), core]) {
    const result = host.load({ ...definition, enabledFeatures: [] });
    assert.ok(!result.ok);
    assert.deepEqual(result.errors.map(({ code, schemaPath }) => [code, schemaPath]), [
      ["feature.disabled", "content.stages[0].boss"],
    ]);
  }
  const unsupported = createDanmakuCore().load(definition);
  assert.equal(!unsupported.ok && unsupported.errors[0]!.code, "feature.unsupported");
  const plain = createBossDefinition();
  delete plain.content.stages[0]!.boss;
  assert.ok(core.load(plain).ok);
  assert.ok(core.load(definition).ok);
});

test("requires one matching spawn per selected stage and a warning that fits before it", () => {
  const path = "content.stages[0].boss";
  for (const timeline of [[], [...stage.timeline, ...stage.timeline]]) {
    assert.deepEqual(errors(boss, timeline), [["definition.invalidConstraint", path + ".enemy", stage.id]]);
  }
  assert.deepEqual(errors({ ...boss, enemy: "enemy.missing" }), [["enemy.notFound", path + ".enemy", stage.id]]);
  assert.deepEqual(errors({ ...boss, enemy: "player.default" }), [["id.invalidNamespace", path + ".enemy", stage.id]]);
  for (const warningTicks of [-1, 0.5, 6, "2"]) {
    assert.deepEqual(errors({ ...boss, warningTicks }), [["definition.invalidShape", path + ".warningTicks", stage.id]]);
  }
  assert.deepEqual(errors({ ...boss, timeout: 600 }), [["definition.unknownField", path + ".timeout", stage.id]]);
});

test("checks unique phase ids, descending thresholds ending at zero, step programs and spawn pattern", () => {
  const path = "content.stages[0].boss.phases";
  for (const phases of [[], new Array(65).fill(final)]) {
    assert.deepEqual(errors({ ...boss, phases }), [["definition.invalidConstraint", path, stage.id]]);
  }
  for (const [key, value, code] of [
    ["id", opening!.id, "definition.invalidConstraint"],
    ["id", "", "definition.invalidShape"],
    ["hpTo", 0, "definition.invalidConstraint"],
    ["hpTo", 10, "definition.invalidConstraint"],
    ["hpTo", -1, "definition.invalidShape"],
    ["pattern", "pattern.missing", "pattern.notFound"],
    ["pattern", "enemy.scout", "id.invalidNamespace"],
  ] as const) {
    const phases = [opening, { ...middle, [key]: value }, final];
    assert.deepEqual(errors({ ...boss, phases }), [[code, path + "[1]." + key, stage.id]]);
  }
  assert.deepEqual(errors({ ...boss, phases: [{ ...middle, hpTo: 15 }, { ...final, hpTo: 2 }] }), [
    ["definition.invalidConstraint", path + "[0].hpTo", stage.id],
    ["definition.invalidConstraint", path + "[0].pattern", stage.id],
    ["definition.invalidConstraint", path + "[1].hpTo", stage.id],
  ]);
  const singleFire = createBossDefinition();
  const first = singleFire.content.patterns[0]!;
  delete first.steps;
  first.fireOnSpawn = { bullet: "bullet.red_small", offset: { x: 0, y: 0 } };
  const rejected = core.load(singleFire);
  assert.equal(!rejected.ok && rejected.errors[0]!.schemaPath, path + "[0].pattern");
  delete singleFire.content.stages[0]!.boss!.phases;
  assert.ok(core.load(singleFire).ok);
});

test("counts phase-only difficulties towards the pattern budget even when another stage spawns it directly", () => {
  const game = createBossDefinition();
  const first = game.content.stages[0]!;
  const spawn = first.timeline[0]!;
  game.content.stages = [first, {
    id: "stage.extra", version: 1, difficulties: ["hard"],
    timeline: [{ ...spawn, action: { ...spawn.action, pattern: "pattern.north" } }],
  }];
  const pattern = game.content.patterns[1]!;
  const fire = { bullet: "bullet.red_small", angleDeg: 90, speed: 2 } as const;
  pattern.steps = [{ if: {
    difficulty: ["normal"],
    then: Array.from({ length: 32 }, () => ({ fire: { ...fire, fan: { count: 64, spreadDeg: 63 } } })),
    else: [{ fire }],
  } }];
  const loaded = core.load(game);
  assert.ok(!loaded.ok);
  assert.deepEqual(loaded.errors.map(({ code, schemaPath }) => [code, schemaPath]), [
    ["definition.invalidConstraint", "content.patterns[1].steps"],
  ]);
  assert.match(loaded.errors[0]!.message, /2048 bullets in one tick on normal/);
});

test("malformed phase values are left to the feature's shape diagnostics", () => {
  for (const value of [null, { ...boss, phases: 1 }, { ...boss, phases: [null] }]) {
    assert.equal(errors(value)[0]![0], "definition.invalidShape");
  }
});
