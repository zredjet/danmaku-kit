import type { GameDefinition, ReadonlyEntityState } from "@danmaku-kit/core";
import type { AssetLoadRequest } from "../../../sample-title/src/runtime/assets/asset-loading.ts";
import type { AssetManifest, EffectSheet } from "../../../sample-title/src/runtime/assets/asset-manifest.ts";
import { effectFrameAt, matchesSheetSize } from "../../../sample-title/src/runtime/assets/effect-sheet.ts";
import type { Effect, Effects } from "../runtime/effects.ts";
import type { Flight } from "../runtime/flight.ts";

export type Images = ReadonlyMap<string, HTMLImageElement>;

/** 各画像の結果を集める。必須・代替・省略の判定は音声の結果と一緒に行う。 */
export async function loadImages(
  manifest: AssetManifest,
  requests: readonly AssetLoadRequest[],
): Promise<{ images: Images; failures: ReadonlyMap<string, string> }> {
  const images = new Map<string, HTMLImageElement>();
  const failures = new Map<string, string>();
  await Promise.all(requests.map(async ({ key, url }) => {
    const { path, sheet } = manifest.assets[key]!;
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      failures.set(key, `could not decode ${path}`);
      return;
    }
    if (sheet && !matchesSheetSize(sheet, image.naturalWidth, image.naturalHeight)) {
      failures.set(key, `sheet size mismatch for ${path} (${image.naturalWidth}x${image.naturalHeight})`);
      return;
    }
    images.set(key, image);
  }));
  return { images, failures };
}

const width = 384;
const height = 448;
const tau = Math.PI * 2;

/** Core の座標系で重ねる。敵弾を爆発で隠さず、当たり判定を最後に描く。 */
export class Field {
  readonly #ctx: CanvasRenderingContext2D;
  readonly #images: Images;
  readonly #sheets: ReadonlyMap<string, EffectSheet>;
  readonly #sprites = new Map<string, HTMLImageElement>();
  readonly #radius: number;

  constructor(
    canvas: HTMLCanvasElement, images: Images, definition: GameDefinition, invalidate: () => void,
    sheets: ReadonlyMap<string, EffectSheet>,
  ) {
    const { players, enemies, playerShots, bullets } = definition.content;
    this.#images = images;
    this.#sheets = sheets;
    for (const item of [...players, ...enemies, ...playerShots, ...bullets]) {
      this.#sprites.set(item.id, images.get(item.asset)!);
    }
    this.#radius = players.find((p) => p.id === definition.defaultPlayerId)!.collision.radius;
    this.#ctx = canvas.getContext("2d", { alpha: false })!;
    const resize = () => {
      const scale = Math.max(1, Math.min(4, canvas.clientWidth * devicePixelRatio / width));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      this.#ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      invalidate();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
  }

  draw(flight: Flight, fx: Effects): void {
    const ctx = this.#ctx;
    this.#background(flight);
    const state = flight.frame?.state;
    if (!state) return;
    const player = state.entities.find((e) => e.kind === "player")!;
    const { x, y } = player.position;
    const guard = Math.max(state.player.invincibleTicksRemaining, state.features?.bombInvincibleTicksRemaining ?? 0);
    for (const item of state.entities) {
      if (item.kind === "enemy") {
        if (item.id === state.features?.boss?.entityId) {
          ctx.shadowColor = flight.sector.color;
          ctx.shadowBlur = 15;
        }
        this.#sprite(item);
        ctx.shadowBlur = 0;
      }
    }
    ctx.globalAlpha = 0.78;
    for (const item of state.entities) if (item.kind === "playerShot") this.#sprite(item);
    ctx.globalAlpha = 1;
    if (state.player.lives) {
      for (const dx of [-4, 4]) this.#sheet("jet", flight.tick, x + dx, y + 14, 0.57);
      ctx.globalAlpha = guard && flight.tick % 6 < 3 ? 0.5 : 1;
      this.#sprite(player);
      ctx.globalAlpha = 1;
    }
    for (const item of fx.items) this.#sheet(item.key, item.age, item.x, item.y, item.size);
    if (fx.damage || fx.bomb) {
      ctx.fillStyle = fx.damage ? "#ff3767" : "#70fbff";
      ctx.globalAlpha = (fx.damage + fx.bomb * 0.4) * 0.012;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }
    if (guard || fx.graze || flight.focus) {
      ctx.lineWidth = guard ? 1.6 : 0.7;
      ctx.strokeStyle = guard ? "#65fff7" : fx.graze ? "#ffe999" : "#80ffff9c";
      ctx.beginPath();
      ctx.arc(x, y, guard ? 20 : 11, 0, tau);
      ctx.stroke();
    }
    if (!flight.cleared) {
      for (const item of state.entities) if (item.kind === "enemyBullet") this.#sprite(item);
    }
    if (state.player.lives && (flight.focus || guard || fx.graze)) {
      ctx.beginPath();
      ctx.arc(x, y, this.#radius, 0, tau);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#070022";
      ctx.stroke();
      ctx.fillStyle = guard ? "#52fff2" : "#fff";
      ctx.fill();
    }
  }

  #sprite(entity: ReadonlyEntityState): void {
    const img = this.#sprites.get(entity.definitionId)!;
    const { x, y } = entity.position;
    this.#ctx.drawImage(img, x - img.naturalWidth / 2, y - img.naturalHeight / 2);
  }

  #sheet(key: Effect["key"] | "jet", age: number, x: number, y: number, scale: number): void {
    const id = "fx." + key;
    const sheet = this.#sheets.get(id);
    const img = this.#images.get(id);
    if (!sheet || !img) return;
    const index = effectFrameAt(sheet, age);
    if (index === null) return;
    const { width: w, height: h, columns, anchor } = sheet;
    this.#ctx.drawImage(img, index % columns * w, Math.floor(index / columns) * h, w, h,
      x - anchor.x * scale, y - anchor.y * scale, w * scale, h * scale);
  }

  #background({ sector, tick, bossTick }: Flight): void {
    const ctx = this.#ctx;
    const img = this.#images.get("art." + sector.art);
    if (img) {
      const h = img.naturalHeight * width / img.naturalWidth;
      const progress = Math.min(1, tick / (bossTick + 300));
      const pan = sector.art === "orbit" ? 1 - progress * 0.58 : 1 - progress;
      ctx.drawImage(img, 0, (height - h) * pan, width, h);
      ctx.fillStyle = sector.art === "reentry" ? "#11071c80" : "#01051946";
    } else {
      ctx.fillStyle = "#010519";
    }
    ctx.fillRect(0, 0, width, height);
    if (sector.art === "facility") {
      for (let row = -1; row < 5; row++) {
        const y = row * 112 + tick * 1.8 % 112;
        for (const x of [0, width - 13]) {
          ctx.fillStyle = "#092029";
          ctx.fillRect(x, y, 13, 72);
          ctx.fillStyle = "#70ffe8aa";
          ctx.fillRect(x + 6, y + 3, 1, 43);
          ctx.fillStyle = "#ffad5288";
          for (let i = 0; i < 3; i++) ctx.fillRect(x + 2, y + 51 + i * 5, 9, 2);
        }
      }
    } else {
      const descent = sector.art === "reentry";
      for (let i = 0; i < (descent ? 38 : 90); i++) {
        const layer = 1 + i % 3;
        const y = (i * 137.7 + tick * layer * (descent ? 2.5 : 0.48)) % 500 - 44;
        const x = (i * 47.85 + (descent ? (500 - y) / 9 : 0)) % width;
        ctx.fillStyle = descent ? "#fbb98750" : "#a3d7ff83";
        ctx.fillRect(x, y, 0.35 + layer * 0.13, descent ? layer * 9 : layer);
      }
    }
  }
}
