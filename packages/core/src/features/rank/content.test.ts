import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type GameDefinition, type RankRule } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { rankFeature } from "@danmaku-kit/core/features/rank";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";

const core = createDanmakuCore({ features: [rankFeature, bombFeature] });
const minimum = createMinimumDefinition();
const rule: RankRule = {
  id: "rank.default", version: 1, enabled: true, initial: 1, min: 0.1, max: 10,
  modifiers: { scoreGain: 0.00001, playerDeath: -0.15 },
  appliesTo: { enemyHp: false, bulletSpeed: true, fireInterval: false },
};
const definition: GameDefinition = {
  ...minimum, enabledFeatures: ["rank"], defaultRankRuleId: rule.id,
  content: { ...minimum.content, features: { rankRules: [rule] } },
};

function errors(input: unknown) {
  const result = core.load(input as GameDefinition);
  assert.equal(result.ok, false);
  return !result.ok && result.errors.map(({ code, schemaPath }) => [code, schemaPath]);
}

function withRules(...rankRules: unknown[]) {
  return { ...definition, content: { ...minimum.content, features: { rankRules } } };
}

test("requires a selected rank rule exactly when rank is enabled", () => {
  const unregistered = createDanmakuCore().load(definition);
  assert.deepEqual(!unregistered.ok && unregistered.errors.map((error) => error.code), ["feature.unsupported"]);
  assert.ok(core.load(definition).ok);
  assert.deepEqual(errors({ ...definition, enabledFeatures: [] }), [["feature.disabled", "defaultRankRuleId"]]);
  assert.deepEqual(errors({ ...minimum, enabledFeatures: ["rank"], content: definition.content }), [
    ["definition.invalidShape", "defaultRankRuleId"],
  ]);
  assert.deepEqual(errors(withRules()), [["rank.notFound", "defaultRankRuleId"]]);
  assert.deepEqual(errors({ ...definition, defaultRankRuleId: "affinity.default" }), [["id.invalidNamespace", "defaultRankRuleId"]]);
  assert.deepEqual(errors(withRules(rule, rule)), [["id.duplicate", "content.features.rankRules[1].id"]]);
  assert.deepEqual(errors({ ...definition, content: minimum.content }), [["definition.invalidShape", "content.features.rankRules"]]);
  const disabled = core.load({ ...minimum, content: definition.content });
  assert.deepEqual(disabled.ok && disabled.warnings.map(({ code, schemaPath }) => [code, schemaPath]), [
    ["feature.disabledContent", "content.features.rankRules"],
  ]);
});

test("checks the rank interval, finite modifiers and allowed application targets for all rules", () => {
  assert.deepEqual(errors(withRules(
    { ...rule, min: 0.09, max: 10.1, modifiers: { scoreGain: "1" } },
    {
      ...rule, min: 2, initial: 1, max: 0.8, enabled: false,
      appliesTo: { enemyHp: true, bulletSpeed: 1 },
    },
  )), [
    ["definition.invalidShape", "content.features.rankRules[0].min"],
    ["definition.invalidShape", "content.features.rankRules[0].max"],
    ["definition.invalidShape", "content.features.rankRules[0].modifiers.scoreGain"],
    ["definition.invalidShape", "content.features.rankRules[0].modifiers.playerDeath"],
    ["definition.invalidShape", "content.features.rankRules[1].enabled"],
    ["definition.invalidShape", "content.features.rankRules[1].min"],
    ["definition.invalidShape", "content.features.rankRules[1].initial"],
    ["definition.invalidShape", "content.features.rankRules[1].appliesTo.enemyHp"],
    ["definition.invalidShape", "content.features.rankRules[1].appliesTo.bulletSpeed"],
    ["definition.invalidShape", "content.features.rankRules[1].appliesTo.fireInterval"],
  ]);
});

test("allows the bombUse modifier only when bomb is enabled, including zero", () => {
  const modified = { ...rule, modifiers: { ...rule.modifiers, bombUse: 0 } };
  assert.deepEqual(errors(withRules(modified)), [["feature.disabled", "content.features.rankRules[0].modifiers.bombUse"]]);
  const both = core.load({
    ...definition, enabledFeatures: ["rank", "bomb"],
    content: {
      ...minimum.content,
      players: [{ ...minimum.content.players[0]!, bomb: { definition: null } }],
      features: { rankRules: [modified], bombs: [] },
    },
  });
  assert.ok(both.ok);
  assert.deepEqual(both.warnings, []);
});
