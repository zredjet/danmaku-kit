import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type PlayerDefinition } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";

const core = createDanmakuCore({ features: [grazeFeature] });
const minimum = createMinimumDefinition();
const player = minimum.content.players[0]!;

function loadPlayers(...players: PlayerDefinition[]) {
  return core.load({ ...minimum, enabledFeatures: ["graze"], content: { ...minimum.content, players } });
}

test("accepts either oncePerBullet setting and a fractional graze radius outside the hit radius", () => {
  const loaded = loadPlayers(
    { ...player, graze: { radius: 3.01, oncePerBullet: false } },
    { ...player, id: "player.other", graze: { radius: 12, oncePerBullet: true } },
  );
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.warnings, []);
});

test("checks every player against its own hit radius and reports the player id and index", () => {
  const graze = { radius: 12, oncePerBullet: true };
  const loaded = loadPlayers(
    { ...player, graze },
    { ...player, id: "player.missing" },
    { ...player, id: "player.equal", collision: { radius: 12 }, graze },
    { ...player, id: "player.inside", collision: { radius: 13 }, graze },
  );
  assert.deepEqual(!loaded.ok && loaded.errors.map(({ code, schemaPath, referrerId }) => [code, schemaPath, referrerId]), [
    ["definition.invalidShape", "content.players[1].graze", "player.missing"],
    ["definition.invalidShape", "content.players[2].graze.radius", "player.equal"],
    ["definition.invalidShape", "content.players[3].graze.radius", "player.inside"],
  ]);
});

test("rejects malformed graze fields with their individual schema paths", () => {
  const players = [null, [], {}, { radius: "12", oncePerBullet: 1, extra: false }].map((graze, index) => ({
    ...player,
    id: index === 0 ? player.id : `player.other_${index}`,
    graze,
  }));
  const loaded = loadPlayers(...players as unknown as PlayerDefinition[]);
  assert.deepEqual(!loaded.ok && loaded.errors.map(({ code, schemaPath }) => [code, schemaPath]), [
    ["definition.invalidShape", "content.players[0].graze"],
    ["definition.invalidShape", "content.players[1].graze"],
    ["definition.invalidShape", "content.players[2].graze.radius"],
    ["definition.invalidShape", "content.players[2].graze.oncePerBullet"],
    ["definition.unknownField", "content.players[3].graze.extra"],
    ["definition.invalidShape", "content.players[3].graze.radius"],
    ["definition.invalidShape", "content.players[3].graze.oncePerBullet"],
  ]);
});

test("rejects a non-finite graze radius at the plain data boundary", () => {
  for (const radius of [NaN, Infinity, -Infinity]) {
    const loaded = loadPlayers({ ...player, graze: { radius, oncePerBullet: true } });
    assert.deepEqual(!loaded.ok && loaded.errors.map(({ code }) => code), ["definition.invalidShape"]);
  }
});
