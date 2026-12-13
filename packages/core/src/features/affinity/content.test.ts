import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type GameDefinition } from "@danmaku-kit/core";
import { affinityFeature } from "@danmaku-kit/core/features/affinity";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";
import { createAffinityDefinition } from "./test-support/definition.ts";

const core = createDanmakuCore({ features: [affinityFeature] });
const definition = createAffinityDefinition();
const { content } = definition;
const colors = content.features!.affinities![0]!;

function errors(input: unknown) {
  const result = core.load(input as GameDefinition);
  assert.equal(result.ok, false);
  return !result.ok && result.errors.map(({ code, schemaPath }) => [code, schemaPath]);
}

function withRules(...affinities: unknown[]) {
  return { ...definition, content: { ...content, features: { affinities } } };
}

test("checks the selected rule, both names and the switch and interaction contracts", () => {
  const unregistered = createDanmakuCore().load(definition);
  assert.deepEqual(!unregistered.ok && unregistered.errors.map((error) => error.code), ["feature.unsupported"]);
  assert.ok(core.load(definition).ok);
  assert.deepEqual(errors(withRules()), [["affinity.notFound", "defaultAffinityRulesId"]]);
  assert.deepEqual(errors({ ...definition, defaultAffinityRulesId: "rank.colors" }), [["id.invalidNamespace", "defaultAffinityRulesId"]]);
  assert.deepEqual(errors(withRules(colors, colors)), [["id.duplicate", "content.features.affinities[1].id"]]);
  assert.deepEqual(errors(withRules({
    ...colors, values: ["none", "red"], chain: {},
    rules: {
      same: { ...colors.rules.same, playerBulletVsEnemy: "bonus" },
      opposite: { ...colors.rules.opposite, enemyBulletVsPlayer: "absorb" },
      switch: { cooldownTicks: 0, keepsShotBuffer: false },
    },
  })), [
    ["definition.unknownField", "content.features.affinities[0].chain"],
    ["definition.invalidShape", "content.features.affinities[0].values[0]"],
    ["definition.invalidShape", "content.features.affinities[0].rules.same.playerBulletVsEnemy"],
    ["definition.invalidShape", "content.features.affinities[0].rules.opposite.enemyBulletVsPlayer"],
    ["definition.invalidShape", "content.features.affinities[0].rules.switch.cooldownTicks"],
    ["definition.invalidShape", "content.features.affinities[0].rules.switch.keepsShotBuffer"],
  ]);
  for (const values of [["red", "red"], ["red"], ["red", "blue", "green"]]) {
    assert.deepEqual(errors(withRules({ ...colors, values })), [["definition.invalidShape", "content.features.affinities[0].values"]]);
  }
  for (const name of ["\ud800", "青".repeat(2731), " "]) {
    assert.deepEqual(errors(withRules({ ...colors, values: ["red", name] })), [
      ["definition.invalidShape", "content.features.affinities[0].values[1]"],
    ]);
  }
});

test("checks player, enemy and bullet affinities against only the selected rule", () => {
  const player = content.players[0]!;
  const other = { ...colors, id: "affinity.other", values: ["green", "red"] };
  assert.deepEqual(errors({
    ...definition,
    content: {
      ...content, features: { affinities: [other, colors] },
      players: [
        player, { ...player, id: "player.other", initialAffinity: "green", availableAffinities: ["green", "red"] },
        { ...createMinimumDefinition().content.players[0], id: "player.missing" },
      ],
      enemies: [{ ...content.enemies[0], affinity: "green" }],
      bullets: [{ ...content.bullets[0], affinity: "green" }],
    },
  }), [
    ["definition.invalidConstraint", "content.players[1].availableAffinities[0]"],
    ["definition.invalidShape", "content.players[1].initialAffinity"],
    ["definition.invalidShape", "content.players[2].availableAffinities"],
    ["definition.invalidShape", "content.players[2].initialAffinity"],
    ["definition.invalidShape", "content.enemies[0].affinity"],
    ["definition.invalidShape", "content.bullets[0].affinity"],
  ]);
});

test("permits neutral enemies and bullets even when affinity is disabled or unregistered", () => {
  const minimum = createMinimumDefinition();
  const neutral = {
    ...minimum.content,
    enemies: [{ ...content.enemies[0]!, affinity: "none" }],
    bullets: [{ ...content.bullets[0]!, affinity: "none" }],
  };
  for (const host of [createDanmakuCore(), core]) {
    const valid = host.load({ ...minimum, content: neutral });
    assert.deepEqual(valid.ok && valid.warnings, []);
    const disabled = host.load({ ...minimum, content: { ...neutral, features: { affinities: [colors] } } });
    assert.deepEqual(disabled.ok && disabled.warnings.map(({ code, schemaPath }) => [code, schemaPath]), [
      ["feature.disabledContent", "content.features.affinities"],
    ]);
  }
  assert.deepEqual(errors({
    ...definition, enabledFeatures: [],
    content: { ...content, enemies: [{ ...content.enemies[0], affinity: "blue" }], bullets: [{ ...content.bullets[0], affinity: "red" }] },
  }), [
    ["feature.disabled", "defaultAffinityRulesId"],
    ["feature.disabled", "content.players[0].initialAffinity"],
    ["feature.disabled", "content.players[0].availableAffinities"],
    ["feature.disabled", "content.enemies[0].affinity"],
    ["feature.disabled", "content.bullets[0].affinity"],
  ]);
});
