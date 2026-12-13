import type { InputFrame } from "@danmaku-kit/core";

/** adapter が次の tick に入力配列を使い回しても、確定済みの操作を保持する。 */
export function recordInput(input: InputFrame): InputFrame {
  if (Object.isFrozen(input) && Object.isFrozen(input.axes) && Object.isFrozen(input.held)
    && Object.isFrozen(input.pressed) && Object.isFrozen(input.released)) return input;
  return Object.freeze({
    tick: input.tick,
    axes: Object.freeze({ ...input.axes }),
    held: Object.freeze([...input.held]),
    pressed: Object.freeze([...input.pressed]),
    released: Object.freeze([...input.released]),
  });
}
