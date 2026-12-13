import type { GameFrame, ReadonlyEntityState } from "@danmaku-kit/core";
import type { Flight } from "./flight.ts";
import { sheets, type Sheet } from "./sheets.ts";

export type Effect = { key: Sheet; x: number; y: number; age: number; size: number };
type EventSound = "shot" | "hit" | "damage" | "burst" | "bomb" | "boss" | "warning";
type Point = { x: number; y: number };

/** 表示側の時計。最終 tick 後にも撃破演出だけ進められる。 */
export class Effects {
  items: Effect[] = [];
  graze = 0;
  damage = 0;
  bomb = 0;
  #previous = new Map<number, ReadonlyEntityState>();

  update(): void {
    this.graze = Math.max(0, this.graze - 1);
    this.damage = Math.max(0, this.damage - 1);
    this.bomb = Math.max(0, this.bomb - 1);
    this.items = this.items.filter((item) => ++item.age < sheets[item.key].step * sheets[item.key].frames);
  }

  #spawn(key: Sheet, { x, y }: Point, size = 1): void {
    if (this.items.length >= 64) this.items.shift();
    this.items.push({ key, x, y, size, age: 0 });
  }

  collect(flight: Flight, frame: GameFrame, sound: (cue: EventSound) => void): void {
    const player = frame.state.entities.find((e) => e.kind === "player")!;
    if (frame.tick === flight.bossTick - 120) sound("warning");
    for (const event of frame.events) {
      switch (event.type) {
        case "playerShotsSpawnedBatch":
          sound("shot");
          break;
        case "bombUsed":
          sound("bomb");
          this.bomb = 30;
          this.#spawn("bomb", player.position, 2);
          break;
        case "playerGrazed":
          this.graze = 10;
          break;
        case "playerHit":
          sound("damage");
          this.damage = 18;
          this.#spawn("burst", player.position);
          break;
        case "entityDestroyed": {
          const previous = this.#previous.get(event.entityId);
          if (!previous) break;
          if (event.entityKind === "enemy") {
            const key = previous.definitionId === flight.sector.boss ? "boss" : "burst";
            this.#spawn(key, previous.position, key === "boss" ? 1.3 : 0.9);
            sound(key);
          } else if (event.entityKind === "playerShot") {
            this.#spawn("hit", previous.position, 0.62);
            sound("hit");
          }
          break;
        }
      }
    }
    this.#previous.clear();
    for (const entity of frame.state.entities) {
      if (entity.kind === "enemy" || entity.kind === "playerShot") this.#previous.set(entity.id, entity);
    }
  }
}
