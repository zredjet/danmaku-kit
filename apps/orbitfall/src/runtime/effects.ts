import type { GameFrame } from "@danmaku-kit/core";
import type { EffectSheet } from "../../../sample-title/src/runtime/assets/asset-manifest.ts";
import { effectSheetTicks } from "../../../sample-title/src/runtime/assets/effect-sheet.ts";
import type { Flight } from "./flight.ts";

export type Effect = {
  key: "hit" | "burst" | "bomb" | "boss";
  x: number;
  y: number;
  age: number;
  size: number;
  duration: number;
};
type EventSound = "shot" | "hit" | "damage" | "burst" | "bomb" | "boss" | "warning";
type Point = { x: number; y: number };

/** 表示側の時計。最終 tick 後にも撃破演出だけ進められる。 */
export class Effects {
  items: Effect[] = [];
  graze = 0;
  damage = 0;
  bomb = 0;
  #previous?: GameFrame;
  readonly #sheets: ReadonlyMap<string, EffectSheet>;

  constructor(sheets: ReadonlyMap<string, EffectSheet>) {
    this.#sheets = sheets;
  }

  update(): void {
    this.graze = Math.max(0, this.graze - 1);
    this.damage = Math.max(0, this.damage - 1);
    this.bomb = Math.max(0, this.bomb - 1);
    this.items = this.items.filter((item) => ++item.age < item.duration);
  }

  #spawn(key: Effect["key"], { x, y }: Point, size = 1): void {
    const sheet = this.#sheets.get("fx." + key);
    if (!sheet) return;
    if (this.items.length >= 64) this.items.shift();
    // イベントの演出は、代替画像がループ指定でも 1 周で終える。
    this.items.push({ key, x, y, size, age: 0, duration: effectSheetTicks(sheet) });
  }

  collect(flight: Flight, frame: GameFrame, sound: (cue: EventSound) => void): void {
    const player = frame.state.entities.find((e) => e.kind === "player")!;
    const defeated = frame.events.find((event) => event.type === "bossDefeated");
    for (const event of frame.events) {
      switch (event.type) {
        case "bossWarning":
          sound("warning");
          break;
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
          if (event.entityKind === "enemyBullet") break;
          const previous = event.position && event.definitionId ? undefined
            : this.#previous?.state.entities.find((e) => e.id === event.entityId);
          const position = event.position ?? previous?.position;
          if (!position) break;
          if (event.entityKind === "enemy") {
            const isBoss = defeated ? defeated.entityId === event.entityId
              : !frame.state.features?.boss && (event.definitionId ?? previous?.definitionId) === flight.boss.enemy;
            const key = isBoss ? "boss" : "burst";
            this.#spawn(key, position, key === "boss" ? 1.3 : 0.9);
            sound(key);
          } else {
            this.#spawn("hit", position, 0.62);
            sound("hit");
          }
          break;
        }
      }
    }
    this.#previous = frame;
  }
}
