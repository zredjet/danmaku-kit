import assert from "node:assert/strict";
import test from "node:test";

import { createDanmakuCore, type GameDefinition } from "@danmaku-kit/core";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import { pickupFeature } from "@danmaku-kit/core/features/pickup";
import { createMinimumDefinition } from "../../../../../tests/fixtures/minimum-game-definition.ts";

const minimum = createMinimumDefinition();
const players = [{ ...minimum.content.players[0]!, graze: { radius: 12, oncePerBullet: true } }];

test("gates player.graze by registration and enabledFeatures without a dedicated collection", () => {
  for (const registered of [false, true]) {
    const core = createDanmakuCore({ features: registered ? [grazeFeature] : [] });
    assert.ok(core.load(minimum).ok);
    const disabled = core.load({ ...minimum, content: { ...minimum.content, players } });
    assert.deepEqual(!disabled.ok && disabled.errors.map(({ code, schemaPath, targetId }) => [code, schemaPath, targetId]), [
      ["feature.disabled", "content.players[0].graze", "graze"],
    ]);
    const enabled = core.load({ ...minimum, enabledFeatures: ["graze"], content: { ...minimum.content, players } });
    if (registered) {
      assert.ok(enabled.ok);
      assert.deepEqual(enabled.warnings, []);
    } else {
      assert.deepEqual(!enabled.ok && enabled.errors.map(({ code, schemaPath }) => [code, schemaPath]), [
        ["feature.unsupported", "enabledFeatures"],
      ]);
    }
  }
});

test("registers pickup and graze independently and keeps the pickup collection requirement", () => {
  const core = createDanmakuCore({ features: [pickupFeature, grazeFeature] });
  const both: GameDefinition = {
    ...minimum,
    enabledFeatures: ["pickup", "graze"],
    content: { ...minimum.content, players, features: { pickups: [] } },
  };
  assert.ok(core.load(both).ok);
  assert.ok(core.load({ ...both, enabledFeatures: ["pickup"], content: { ...both.content, players: minimum.content.players } }).ok);
  const missing = core.load({ ...both, content: { ...minimum.content, players } });
  assert.deepEqual(!missing.ok && missing.errors.map(({ code, schemaPath }) => [code, schemaPath]), [
    ["definition.invalidShape", "content.features.pickups"],
  ]);
  const unknown = core.load({ ...both, content: { ...both.content, features: { pickups: [], graze: [] } } } as GameDefinition);
  assert.deepEqual(!unknown.ok && unknown.errors.map(({ code, message }) => [code, message]), [
    ["definition.unknownField", "Unknown field at content.features.graze"],
  ]);
});
