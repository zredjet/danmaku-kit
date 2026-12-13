import { Loader, Scene } from "phaser";

import { planAssetLoads, resolveAssetLoadResults } from "../assets/asset-loading.ts";
import type { AssetLoadRequest, AssetStatus } from "../assets/asset-loading.ts";
import type { AssetManifest, EffectSheet } from "../assets/asset-manifest.ts";
import { matchesSheetSize, resolveEffectSheets } from "../assets/effect-sheet.ts";
import type { AudioPort } from "../audio/audio-status.ts";
import { buildLoadingHudView, type HudPort } from "../hud/hud-view.ts";
import type { GameShell } from "../lifecycle/game-shell.ts";
import { describeRuntimeEvent } from "../runtime-event.ts";
import type { RuntimeEvent } from "../runtime-event.ts";
import { resolveDefinitionTextures } from "../view/definition-assets.ts";
import type { ViewPoolPlan } from "../view/view-pool-plan.ts";
import { addScaledSvgFile } from "./svg-file.ts";

export type BootSceneOptions = Readonly<{
  assetManifest: AssetManifest;
  /** manifest の相対 path と合成する base URL（Vite の `import.meta.env.BASE_URL`）。 */
  baseUrl: string;
  embeddedAssets?: ReadonlyMap<string, string>;
  audio: AudioPort;
  /** definition id から content の asset key を引く表。 */
  definitionAssets: ReadonlyMap<string, string>;
  viewPoolPlan: ViewPoolPlan;
  /** SVG の sprite を rasterize する倍率（`svgRasterScaleFor()`）。 */
  svgRasterScale: number;
  shell: Pick<GameShell, "beginLoading">;
  hud: HudPort;
  /** asset を読み終えて stage を始められる（`ready`）か、始められない（`error`）と分かったときに呼ぶ。 */
  reportAssetStatus: (status: Exclude<AssetStatus, "loading">) => void;
}>;

/** loading が済んだ stage scene へ渡す、texture と view pool の見積もり。 */
export type StageSceneData = Readonly<{
  loadedKeys: ReadonlyMap<string, string>;
  sheets: ReadonlyMap<string, EffectSheet>;
  /** definition id から、読み込み済みの texture の key を引く表。fallback を使った asset は fallback の key になる。 */
  textures: ReadonlyMap<string, string>;
  /** definition id から、その definition が使う asset の key を引く表（hot reload で読み直した asset の texture に向け直すため）。 */
  definitionAssets: ReadonlyMap<string, string>;
  /** 読み込み済みの texture の key から、texture の画素数と内部解像度で描く大きさの比を引く表。 */
  textureScales: ReadonlyMap<string, number>;
  viewPoolCapacities: Extract<ViewPoolPlan, { ok: true }>["capacities"];
  /** fallback や省略のように、stage は始められるが debug HUD に出す asset の出来事。 */
  assetEvents: readonly RuntimeEvent[];
}>;

/**
 * lifecycle の loading の前半にあたる scene（design 6、17）。
 *
 * lifecycle を loading へ進め、manifest の sprite を base URL と合成して preload する。読み込めなかった asset に design 17 の規則
 * （required は開始を止め、fallback があれば使い、省略できるものは省略する）を当てる。asset の出来事は log に出し、stage を始められる
 * ときは texture と view pool の見積もりを stage scene へ渡す（view pool の準備までが loading）。始められないときは理由を HUD に
 * 出して止まる。
 */
export class BootScene extends Scene {
  readonly #options: BootSceneOptions;
  readonly #failures = new Map<string, string>();
  #requests: readonly AssetLoadRequest[] = [];
  #audioFailures?: Promise<ReadonlyMap<string, string>>;

  constructor(options: BootSceneOptions) {
    super("boot");
    this.#options = options;
  }

  preload(): void {
    const { assetManifest, baseUrl, svgRasterScale, embeddedAssets, audio } = this.#options;
    const plan = planAssetLoads(assetManifest, baseUrl, svgRasterScale, embeddedAssets);
    if (plan.audioRequests.length) this.#audioFailures = audio.preload(plan.audioRequests);
    this.#requests = plan.requests;
    for (const [key, reason] of plan.notLoaded) {
      this.#failures.set(key, reason);
    }
    this.load.on(Loader.Events.FILE_LOAD_ERROR, (file: Loader.File) => {
      this.#failures.set(file.key, `could not load ${assetManifest.assets[file.key]?.path ?? file.key}`);
    });
    this.#options.shell.beginLoading();
    const { hud } = this.#options;
    hud.render(buildLoadingHudView("assets 0%"));
    this.load.on(Loader.Events.PROGRESS, (value: number) => {
      hud.render(buildLoadingHudView(`assets ${Math.round(value * 100)}%`));
    });
    for (const request of plan.requests) {
      if (request.format === "svg") {
        addScaledSvgFile(this.load, request.key, request.url, request.rasterScale);
      } else {
        this.load.image(request.key, request.url);
      }
    }
  }

  create(): void {
    // Phaser は取得の失敗だけを FILE_LOAD_ERROR で知らせ、画像や SVG として処理できなかった file は texture に加えずに黙って捨てる
    // （dev server が存在しない path に index.html を返す場合もこちらになる。SVG は `addScaledSvgFile()` が解析の例外を処理の失敗に
    // 変える）。texture ができなかった asset も失敗として数える。
    for (const request of this.#requests) {
      if (this.#failures.has(request.key)) continue;
      const { path, sheet } = this.#options.assetManifest.assets[request.key]!;
      if (!this.textures.exists(request.key)) {
        this.#failures.set(request.key, `could not decode ${path}`);
      } else if (sheet) {
        const { width, height } = this.textures.get(request.key).getSourceImage();
        if (!matchesSheetSize(sheet, width, height)) {
          this.#failures.set(request.key, `sheet size mismatch for ${path} (${width}x${height})`);
        }
      }
    }
    if (!this.#audioFailures) return this.#finish();
    void this.#audioFailures.then((failures) => {
      if (!this.sys.isActive()) return;
      for (const [key, reason] of failures) this.#failures.set(key, reason);
      this.#finish();
    });
  }

  #finish(): void {
    const outcome = resolveAssetLoadResults(this.#options.assetManifest, this.#failures);
    for (const event of outcome.events) {
      console.warn(`[sample-title] ${describeRuntimeEvent(event)}`);
    }
    if (!outcome.ok) {
      this.#fail("Asset load failed", outcome.events.map(describeRuntimeEvent));
      return;
    }
    const textures = resolveDefinitionTextures(this.#options.definitionAssets, outcome.loadedKeys);
    if (!textures.ok) {
      this.#fail("Entity sprites are missing", textures.missingAssets);
      return;
    }
    const plan = this.#options.viewPoolPlan;
    if (!plan.ok) {
      this.#fail("View pool budget exceeded", [plan.error]);
      return;
    }
    this.#options.audio.ready(outcome.loadedKeys);
    this.#options.reportAssetStatus("ready");
    const data: StageSceneData = {
      loadedKeys: outcome.loadedKeys,
      sheets: resolveEffectSheets(this.#options.assetManifest, outcome.loadedKeys),
      textures: textures.textures,
      definitionAssets: this.#options.definitionAssets,
      textureScales: new Map(this.#requests.map((request) => [request.key, request.rasterScale])),
      viewPoolCapacities: plan.capacities,
      assetEvents: outcome.events,
    };
    this.scene.start("stage", data);
  }

  #fail(title: string, lines: readonly string[]): void {
    this.#options.reportAssetStatus("error");
    this.#options.hud.showError(title, lines);
  }
}
