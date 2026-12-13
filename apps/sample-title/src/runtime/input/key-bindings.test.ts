import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_KEY_BINDINGS, keyBindingsFor, resolveKeyBindings } from "./key-bindings.ts";

test("resolves the default bindings with one action per physical key", () => {
  const actionsByKey = resolveKeyBindings(DEFAULT_KEY_BINDINGS);

  assert.deepEqual(Object.fromEntries(actionsByKey), {
    ArrowLeft: "moveLeft",
    ArrowRight: "moveRight",
    ArrowUp: "moveUp",
    ArrowDown: "moveDown",
    KeyZ: "shot",
    ShiftLeft: "focus",
    ShiftRight: "focus",
    KeyX: "bomb",
    KeyC: "switchAffinity",
    Escape: "pause",
    KeyP: "pause",
    Enter: "confirm",
    Space: "confirm",
    Backquote: "toggleDebug",
    F3: "toggleDebug",
    KeyV: "replay",
  });
});

test("only binds optional gameplay actions when enabled by the content", () => {
  for (const enabledFeatures of [[], ["bomb"], ["affinity"], ["bomb", "affinity"]] as const) {
    const bindings = resolveKeyBindings(keyBindingsFor({ enabledFeatures }));
    assert.equal(bindings.has("KeyX"), enabledFeatures.some((id) => id === "bomb"));
    assert.equal(bindings.has("KeyC"), enabledFeatures.some((id) => id === "affinity"));
    assert.equal(bindings.get("KeyZ"), "shot");
  }
});

test("rejects a physical key bound to more than one action", () => {
  assert.throws(
    () => resolveKeyBindings([
      { action: "shot", keys: ["KeyZ"] },
      { action: "focus", keys: ["ShiftLeft", "KeyZ"] },
    ]),
    /Key KeyZ is bound to both shot and focus/,
  );
  assert.throws(
    () => resolveKeyBindings([
      { action: "shot", keys: ["KeyZ"] },
      { action: "pause", keys: ["KeyZ"] },
    ]),
    /Key KeyZ is bound to both shot and pause/,
  );
});
