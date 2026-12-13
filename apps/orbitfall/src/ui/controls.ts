import type { DanmakuCore, GameDefinition, InputFrame } from "@danmaku-kit/core";
import { KeyboardInputAdapter } from "../../../sample-title/src/runtime/input/keyboard-input.ts";
import { keyBindingsFor } from "../../../sample-title/src/runtime/input/key-bindings.ts";
import type { Flight } from "../runtime/flight.ts";

type Drag = { id: number; x: number; y: number; clientX: number; clientY: number };
type Point = Readonly<{ x: number; y: number }>;

/** ドラッグは相対移動。タッチもキーと同じ axes と action に変換して記録する。 */
export class Controls {
  readonly keys: KeyboardInputAdapter;
  readonly #start: Point;
  readonly #speed: number;
  readonly #focus: number;
  #drag?: Drag;

  constructor(canvas: HTMLCanvasElement, definition: GameDefinition, simulation: DanmakuCore["simulation"],
    current: () => Flight | undefined) {
    const bindings = keyBindingsFor(definition).map(({ action, keys }) => ({
      action, keys: [...keys, "touch." + action],
    }));
    this.keys = new KeyboardInputAdapter(bindings);
    this.#start = simulation.playerStartPosition;
    const player = definition.content.players.find((p) => p.id === definition.defaultPlayerId)!;
    this.#speed = player.movement.speed;
    this.#focus = player.movement.focusSpeed;
    const edge = (action: string, down: boolean) => {
      this.keys.handleKeyEvent({
        code: "touch." + action, type: down ? "keydown" : "keyup", repeat: false, metaKey: false,
      });
    };
    canvas.onpointerdown = (event) => {
      const flight = current();
      if (!flight || this.#drag || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      const { x, y } = this.#position(flight);
      this.#drag = { id: event.pointerId, x, y, clientX: event.clientX, clientY: event.clientY };
      edge("shot", true);
    };
    canvas.onpointermove = (event) => {
      const drag = this.#drag;
      if (!drag || drag.id !== event.pointerId) return;
      const { width, height } = simulation.playfield;
      const scale = width / canvas.clientWidth;
      drag.x = Math.max(0, Math.min(width, drag.x + (event.clientX - drag.clientX) * scale));
      drag.y = Math.max(0, Math.min(height, drag.y + (event.clientY - drag.clientY) * scale));
      drag.clientX = event.clientX;
      drag.clientY = event.clientY;
    };
    canvas.onlostpointercapture = (event) => {
      if (this.#drag?.id !== event.pointerId) return;
      this.#drag = undefined;
      edge("shot", false);
    };
    for (const action of ["bomb", "focus"]) {
      const button = document.getElementById("touch-" + action)!;
      button.onpointerdown = (event) => {
        if (!current()) return;
        button.setPointerCapture(event.pointerId);
        edge(action, true);
      };
      button.onlostpointercapture = () => edge(action, false);
    }
  }

  #position(flight: Flight): Point {
    return flight.frame?.state.entities.find((e) => e.kind === "player")?.position ?? this.#start;
  }

  reset(): void {
    this.keys.reset();
    this.#drag = undefined;
  }

  sample(flight: Flight): InputFrame {
    const input = this.keys.sampleTicks(flight.tick, 1)[0]!;
    if (!this.#drag) return input;
    const threshold = (input.held.includes("focus") ? this.#focus : this.#speed) / 2;
    const axis = (n: number): -1 | 0 | 1 => n < -threshold ? -1 : n > threshold ? 1 : 0;
    const { x, y } = this.#position(flight);
    return { ...input, axes: { moveX: axis(this.#drag.x - x), moveY: axis(this.#drag.y - y) } };
  }
}
