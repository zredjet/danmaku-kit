import type { GameEvent, GameFrame } from "@danmaku-kit/core";
import type { GameObjects, Scene } from "phaser";

import type { EffectSheet } from "../assets/asset-manifest.ts";
import { effectFrameAt, effectSheetTicks } from "../assets/effect-sheet.ts";
import type { StageSceneData } from "./boot-scene.ts";

type Point = Readonly<{ x: number; y: number }>;
type Animation = { sheet: EffectSheet; image: GameObjects.Image; age: number };

const CAPACITY = 64;

/** シートを Phaser の frame に切り、イベントの演出は 1 周、噴射は自機に追従させる。 */
export class EffectViews {
  readonly #scene: Scene;
  readonly #data: StageSceneData;
  readonly #free: GameObjects.Image[] = [];
  #active: Animation[] = [];
  #jet?: Animation;

  constructor(scene: Scene, data: StageSceneData) {
    this.#scene = scene;
    this.#data = data;
    for (const [key, sheet] of data.sheets) {
      const texture = scene.textures.get(data.loadedKeys.get(key)!);
      for (let i = 0; i < sheet.frames; i++) {
        const frame = String(i);
        if (texture.has(frame)) continue; // 同じ代替先の重複登録を避ける。
        texture.add(frame, 0, i % sheet.columns * sheet.width, Math.floor(i / sheet.columns) * sheet.height,
          sheet.width, sheet.height);
      }
    }
  }

  clear(): void {
    for (const { image } of this.#active) this.#free.push(image.setVisible(false));
    this.#active = [];
    if (this.#jet) {
      this.#free.push(this.#jet.image.setVisible(false));
      this.#jet = undefined;
    }
  }

  usesSheet(id: string): boolean {
    return this.#data.sheets.has(this.#data.definitionAssets.get(id) ?? "");
  }

  /** シートで描いた撃破を除き、従来の spark で描くイベントを返す。 */
  render(deltaMs: number, frame: GameFrame | null, events: readonly GameEvent[]): readonly GameEvent[] {
    const { sheets, definitionAssets } = this.#data;
    if (!sheets.size) return events;
    const elapsed = deltaMs * 60 / 1000;
    this.#active = this.#active.filter((item) => {
      item.age += elapsed;
      if (item.age >= effectSheetTicks(item.sheet)) {
        this.#free.push(item.image.setVisible(false));
        return false;
      }
      this.#show(item);
      return true;
    });
    const player = frame?.state.entities.find((entity) => entity.kind === "player");
    if (player && sheets.has("fx.jet")) {
      this.#jet ??= this.#create("fx.jet", 0.5);
      this.#jet.age = frame!.tick;
      this.#jet.image.setPosition(player.position.x, player.position.y + 10);
      this.#show(this.#jet);
    } else {
      this.#jet?.image.setVisible(false);
    }
    const boss = events.find((event) => event.type === "bossDefeated");
    const sparks: GameEvent[] = [];
    for (const event of events) {
      if (event.type === "bombUsed" && player) this.#spawn(definitionAssets.get(event.bombId), player.position);
      if (event.type === "playerHit" && player) this.#spawn("fx.burst", player.position);
      if (event.type !== "entityDestroyed" || event.entityKind === "enemyBullet") continue;
      if (event.entityKind === "playerShot") {
        this.#spawn("fx.hit", event.position);
      } else {
        const bossDefeated = boss?.entityId === event.entityId && sheets.has("fx.boss");
        if (!this.#spawn(bossDefeated ? "fx.boss" : "fx.burst", event.position)) sparks.push(event);
      }
    }
    return sparks;
  }

  #create(key: string, depth: number): Animation {
    const sheet = this.#data.sheets.get(key)!;
    const texture = this.#data.loadedKeys.get(key)!;
    const image = this.#free.pop() ?? this.#scene.add.image(0, 0, texture, "0");
    image.setTexture(texture, "0").setDepth(depth)
      .setOrigin(sheet.anchor.x / sheet.width, sheet.anchor.y / sheet.height).setVisible(true);
    return { image, sheet, age: 0 };
  }

  #spawn(key: string | undefined, position: Point | undefined): boolean {
    if (!position || !key || !this.#data.sheets.has(key)) return false;
    if (this.#active.length >= CAPACITY) this.#free.push(this.#active.shift()!.image);
    const item = this.#create(key, 1.5);
    item.image.setPosition(position.x, position.y);
    this.#active.push(item);
    return true;
  }

  #show({ sheet, image, age }: Animation): void {
    const index = effectFrameAt(sheet, age);
    image.setVisible(index !== null);
    if (index !== null) image.setFrame(String(index), false, false);
  }
}
