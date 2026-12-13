import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type BombDefinition, type GameDefinition } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";

const minimum = createMinimumDefinition();
const player = minimum.content.players[0]!;
const bullet = minimum.content.bullets[0]!;
const core = createDanmakuCore({ features: [bombFeature, pickupFeature] });
const bomb: BombDefinition = {
  id: "bomb.basic", version: 1, asset: player.asset, cost: 1, invincibleTicks: 1,
  inventory: { initialBombs: 2, maxBombs: 3, refill: { type: "none" } },
  effects: [
    { type: "clearBullets", target: "enemyBullet", radius: "fullScreen", scorePerBullet: 10 },
    { type: "damageEnemies", damage: 30, radius: "fullScreen" },
    { type: "emitEvent", event: "bombUsed" },
  ],
};
const equipped = { ...player, bomb: { definition: bomb.id } };
const definition: GameDefinition = {
  ...minimum, enabledFeatures: ["bomb"],
  content: { ...minimum.content, players: [equipped], features: { bombs: [bomb] } },
};

function errors(content: unknown) {
  const result = core.load({ ...definition, content } as GameDefinition);
  assert.equal(result.ok, false);
  return !result.ok && result.errors.map(({ code, schemaPath }) => [code, schemaPath]);
}

test("requires an explicit bomb or null on every player and validates bullet flags", () => {
  const valid = core.load(definition);
  assert.ok(valid.ok);
  assert.deepEqual(valid.warnings, []);
  const unequipped = core.load({
    ...definition,
    content: { ...definition.content, players: [{ ...player, bomb: { definition: null } }], features: { bombs: [] } },
  });
  assert.ok(unequipped.ok);
  assert.deepEqual(errors({
    ...definition.content, players: [equipped, { ...player, id: "player.alt" }, { ...player, id: "player.wrong", bomb: {} }],
    bullets: [{ ...bullet, clearOnBomb: "true" }],
  }), [
    ["definition.invalidShape", "content.players[1].bomb"],
    ["definition.invalidShape", "content.players[2].bomb.definition"],
    ["definition.invalidShape", "content.bullets[0].clearOnBomb"],
  ]);
});

test("checks the collection, ids, asset and equipped reference before startStage", () => {
  assert.deepEqual(errors({ ...definition.content, features: {} }), [["definition.invalidShape", "content.features.bombs"]]);
  assert.deepEqual(errors({ ...definition.content, features: { bombs: [bomb, bomb] } }), [
    ["id.duplicate", "content.features.bombs[1].id"],
  ]);
  assert.deepEqual(errors({ ...definition.content, features: { bombs: [{ ...bomb, id: "bomb.alt", asset: "fx.missing" }] } }), [
    ["asset.notFound", "content.features.bombs[0].asset"],
    ["bomb.notFound", "content.players[0].bomb.definition"],
  ]);
  assert.deepEqual(errors({ ...definition.content, players: [{ ...player, bomb: { definition: "bullet.small" } }] }), [
    ["id.invalidNamespace", "content.players[0].bomb.definition"],
  ]);
});

test("checks inventory, unique effects, supported targets and the safe clear score", () => {
  const bad = {
    ...bomb,
    cost: 4,
    inventory: { initialBombs: 5, maxBombs: 3, refill: { type: "pickup" } },
    invincibleTicks: 0,
    effects: [
      { type: "clearBullets", target: "playerShot", radius: 60, scorePerBullet: 4_503_599_627_371 },
      { type: "damageEnemies", damage: 0, radius: "fullScreen" },
      bomb.effects[1],
      { type: "emitEvent", event: "playerHit" },
      { type: "unknown" },
    ],
  };
  assert.deepEqual(errors({ ...definition.content, features: { bombs: [bad] } }), [
    ["definition.invalidShape", "content.features.bombs[0].invincibleTicks"],
    ["definition.invalidShape", "content.features.bombs[0].inventory.initialBombs"],
    ["definition.invalidShape", "content.features.bombs[0].cost"],
    ["definition.invalidShape", "content.features.bombs[0].inventory.refill.type"],
    ["definition.invalidShape", "content.features.bombs[0].effects[0].target"],
    ["definition.invalidShape", "content.features.bombs[0].effects[0].scorePerBullet"],
    ["definition.invalidShape", "content.features.bombs[0].effects[0].radius"],
    ["definition.invalidShape", "content.features.bombs[0].effects[1].damage"],
    ["definition.invalidConstraint", "content.features.bombs[0].effects[2].type"],
    ["definition.invalidShape", "content.features.bombs[0].effects[3].event"],
    ["definition.invalidShape", "content.features.bombs[0].effects[4].type"],
  ]);
  const pickup = core.load({
    ...definition, enabledFeatures: ["bomb", "pickup"],
    content: { ...definition.content, features: { bombs: [{ ...bomb, inventory: bad.inventory }], pickups: [] } },
  } as unknown as GameDefinition);
  assert.ok(!pickup.ok && pickup.errors.some(({ schemaPath }) => schemaPath === "content.features.bombs[0].inventory.refill.type"));
});

test("gates bomb references but only warns about clearOnBomb and unused bomb definitions", () => {
  const unregistered = createDanmakuCore().load(definition);
  assert.deepEqual(!unregistered.ok && unregistered.errors.map((error) => error.code), ["feature.unsupported"]);
  for (const host of [core, createDanmakuCore()]) {
    const disabled = host.load({ ...definition, enabledFeatures: [] });
    assert.deepEqual(!disabled.ok && disabled.errors.map((error) => [error.code, error.schemaPath]), [
      ["feature.disabled", "content.players[0].bomb"],
    ]);
    const unused = host.load({
      ...minimum, content: { ...minimum.content, features: { bombs: [bomb] }, bullets: [{ ...bullet, clearOnBomb: false }] },
    });
    assert.deepEqual(unused.ok && unused.warnings.map((warning) => [warning.code, warning.schemaPath]), [
      ["feature.disabledContent", "content.features.bombs"],
      ["feature.disabledContent", "content.bullets[0].clearOnBomb"],
    ]);
  }
});
