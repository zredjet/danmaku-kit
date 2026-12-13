import { Loader, Scene, Scenes, type GameObjects } from "phaser";

import type { AssetLoadRequest } from "../assets/asset-loading.ts";

import type { AudioPort, AudioStatus } from "../audio/audio-status.ts";
import { buildDebugHudLines } from "../hud/debug-lines.ts";
import { buildHudView, buildLoadingHudView, type HudPort } from "../hud/hud-view.ts";
import type { GameLifecycleState } from "../lifecycle/game-lifecycle.ts";
import type { GameShell, GameShellStep } from "../lifecycle/game-shell.ts";
import { describeRuntimeEvent } from "../runtime-event.ts";
import { retargetReloadedTextures } from "../view/definition-assets.ts";
import { HIT_SPARK_BUDGET, HitSparks } from "../view/hit-sparks.ts";
import { ImpactFeedback } from "../view/impact-feedback.ts";
import { isPlayerVisible } from "../view/invincibility-blink.ts";
import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from "../view/playfield.ts";
import { PickupAttraction, collectViewEntities, type ViewEntity } from "../view/view-entities.ts";
import type { StageSceneData } from "./boot-scene.ts";
import { ColliderOverlay } from "./collider-overlay.ts";
import { EffectViews } from "./effect-views.ts";
import { EntityViews } from "./entity-views.ts";
import { HitSparkViews } from "./hit-spark-views.ts";
import { fitCameraToPlayfield } from "./render-scale.ts";
import { addScaledSvgFile } from "./svg-file.ts";

export type StageSceneOptions = Readonly<{
  gameTitle: string;
  shell: GameShell;
  hud: HudPort;
  collisionRadii: ReadonlyMap<string, number>;
  reducedMotion: boolean;
  /** Core と content の version（debug HUD の 1 行目）。content の hot reload で変わる。 */
  versionLabel: () => string;
  audio: AudioPort;
}>;

/** stage start 前の view pool の準備で、1 render frame に作る view の上限。 */
const VIEW_WARMUP_PER_FRAME = 256;

/**
 * loading の後半（view pool の準備）から title、stage、stage 終了までを受け持つ scene。
 *
 * loading（boot scene）が渡した texture と見積もりで view pool を作り、1 render frame に `VIEW_WARMUP_PER_FRAME` 個ずつ作り終えたら
 * lifecycle を title へ進める。以後は render frame ごとに `GameShell` を進め、tick を実行した frame と stage を始めた・離れた frame で
 * `GameFrame.state.entities` と pickup を view へ同期し、HUD（score、lives、状態の見出し、debug）を更新する。無敵中の自機の点滅と撃破の
 * hit spark は render-only の演出として state と event から作り、pause 中は spark を古くしない。debug overlay を表示している間は
 * content の collision radius による collider と debug HUD を出す。
 *
 * keyboard event は Phaser の keyboard plugin を使わず window から受けて shell に渡し、割り当てのある key は browser の既定動作を
 * 止める。window の blur と visibility が hidden になったことは lifecycle の focus lost、window の focus と、focus を持ったまま
 * visible に戻ったことは focus の復帰として渡す。Core の error と view pool の枯渇では scene を止めて HUD に error を出す。
 */
export class StageScene extends Scene {
  readonly #options: StageSceneOptions;
  #data: StageSceneData | null = null;
  #views: EntityViews | null = null;
  #sparkViews: HitSparkViews | null = null;
  #effects?: EffectViews;
  #colliders: ColliderOverlay | null = null;
  #debugOverlayShown = false;
  #audioStatus?: AudioStatus;
  #syncedLifecycle: GameLifecycleState | null = null;
  readonly #sparks = new HitSparks();
  readonly #impact: ImpactFeedback;
  #pulse: GameObjects.Image | null = null;
  readonly #attraction = new PickupAttraction();
  #warming = false;
  #halted = false;
  #assetNotes: readonly string[] = [];
  /** definition id から今当てている texture の key を引く表。hot reload で読み直した asset は、その asset 自身の key に向け直す。 */
  #textures: ReadonlyMap<string, string> = new Map();
  /** hot reload で読み直せた asset の key（fallback の注記を消す）。 */
  readonly #reloadedAssetKeys = new Set<string>();
  #lastEntities: readonly ViewEntity[] = [];
  #textureReloads = 0;

  constructor(options: StageSceneOptions) {
    super("stage");
    this.#options = options;
    this.#impact = new ImpactFeedback(options.reducedMotion);
  }

  init(data: StageSceneData): void {
    this.#data = data;
  }

  create(): void {
    const data = this.#data;
    if (!data) {
      throw new Error("stage scene must be started by the boot scene");
    }
    fitCameraToPlayfield(this);
    this.#assetNotes = data.assetEvents.filter((event) => event.type === "assetFallbackUsed").map(describeRuntimeEvent);
    this.#textures = data.textures;
    this.#views = new EntityViews(this, {
      collisionRadii: this.#options.collisionRadii,
      textures: data.textures,
      textureScales: data.textureScales,
      capacities: data.viewPoolCapacities,
    });
    this.#sparkViews = new HitSparkViews(this, HIT_SPARK_BUDGET.maxActive);
    this.#effects = new EffectViews(this, data);
    this.#pulse = this.add.image(0, 0, "__DEFAULT").setDepth(1.4).setVisible(false);
    this.#colliders = new ColliderOverlay(this, this.#options.collisionRadii);
    this.#warming = true;
    this.#listenToBrowser();
  }

  update(_time: number, delta: number): void {
    const views = this.#views;
    if (this.#halted || !views) {
      return;
    }
    if (this.#warming) {
      const warmed = views.warm(VIEW_WARMUP_PER_FRAME);
      if (!warmed) {
        const { created, capacity } = views.warmProgress;
        this.#options.hud.render(buildLoadingHudView(`views ${created}/${capacity}`));
        return;
      }
      this.#warming = false;
      this.#options.shell.finishLoading();
    }

    const shell = this.#options.shell;
    const step = shell.advance(this.#impact.advance(delta, shell.lifecycle.state));
    if (!step.ok) {
      this.#halt("Core error", step.errors.map((error) => `${error.code}: ${error.message}`));
      return;
    }
    if (step.stageChanged) {
      this.#options.audio.stop();
      this.#impact.clear();
      this.#sparks.clear();
      this.#effects?.clear();
      this.#attraction.clear();
    }
    const { audio } = this.#options;
    audio.paused = step.lifecycle.state === "paused" || document.hidden;
    audio.observe(step.events);
    const audioChanged = this.#audioStatus !== audio.status;
    this.#audioStatus = audio.status;
    const effectDelta = step.lifecycle.state === "paused" ? 0 : delta;
    const sparks = this.#effects?.render(effectDelta, step.frame, step.events) ?? step.events;
    this.#sparks.update(effectDelta, sparks, (id) => views.positionOf(id));
    this.#sparkViews?.render(this.#sparks.active);
    this.#impact.observe(step.lifecycle.state, step.events, step.frame?.state.entities.find((entity) => entity.kind === "player")?.position);
    this.#renderImpact();
    // tick が進まず（高 refresh rate の display や pause 中）、lifecycle も debug overlay も変わらない render frame は、描き直すものが
    // ないので同期も HUD の更新もしない。lifecycle が変わった frame は、点滅を止めて自機を出すためにも同期する。
    const stateChanged = step.stageChanged || step.ticks > 0;
    const lifecycleChanged = step.lifecycle.state !== this.#syncedLifecycle;
    const debugOverlayChanged = step.debugOverlay !== this.#debugOverlayShown;
    this.#syncedLifecycle = step.lifecycle.state;
    this.#debugOverlayShown = step.debugOverlay;
    // pickup feature の pickup も同じ view pool の仕組みで描く。吸い寄せに入った pickup は tick ごとに自機へ寄せる（render-only）。
    // frame が変わるのは tick を進めたか stage が変わった render frame だけなので、それ以外は直前の並びを使う。
    const entities = stateChanged
      ? collectViewEntities(step.frame?.state ?? null, this.#attraction)
      : this.#lastEntities;
    this.#lastEntities = entities;
    if (stateChanged || debugOverlayChanged) {
      // collider は Core の位置に描く（吸い寄せ中の pickup は Core では止まっている）。
      this.#colliders?.draw(collectViewEntities(step.frame?.state ?? null, null), step.debugOverlay);
    }
    if (stateChanged || lifecycleChanged) {
      const exhausted = views.sync(entities, {
        showPlayerHitbox: step.latestInput?.held.includes("focus") ?? false,
        affinity: step.frame?.state.features?.affinity,
        guarded: (step.frame?.state.features?.bombInvincibleTicksRemaining ?? 0) > 0,
        playerVisible: isPlayerVisible(step.lifecycle.state, step.frame?.state.player.invincibleTicksRemaining ?? 0),
      });
      if (exhausted) {
        console.error(`[sample-title] ${describeRuntimeEvent(exhausted)}`);
        this.#halt("Runtime error", [describeRuntimeEvent(exhausted)]);
        return;
      }
    }
    if (stateChanged || lifecycleChanged || debugOverlayChanged || (step.debugOverlay && audioChanged)) {
      this.#options.hud.render(buildHudView(this.#options.gameTitle, step.lifecycle.state, step.frame, step.replay));
      this.#options.hud.setDebugLines(step.debugOverlay ? this.#debugLines(step) : []);
    }
  }

  #renderImpact(): void {
    const { x, y } = this.#impact.offset;
    this.cameras.main.centerOn(PLAYFIELD_WIDTH / 2 + x, PLAYFIELD_HEIGHT / 2 + y);
    const pulse = this.#impact.pulse;
    const texture = pulse && this.#textures.get(pulse.id);
    if (!pulse || !texture || this.#effects?.usesSheet(pulse.id)) {
      this.#pulse?.setVisible(false);
      return;
    }
    const diameter = this.#impact.reducedMotion ? 64 : 36 + 960 * pulse.progress;
    this.#pulse?.setTexture(texture).setDisplaySize(diameter, diameter).setPosition(pulse.origin.x, pulse.origin.y)
      .setVisible(true).setAlpha(1 - pulse.progress);
  }

  #debugLines(step: Extract<GameShellStep, { ok: true }>): readonly string[] {
    const sparkNotes = this.#sparks.droppedTotal > 0 ? [`hit sparks dropped ${this.#sparks.droppedTotal}`] : [];
    return buildDebugHudLines({
      versionLabel: this.#options.versionLabel(),
      lifecycle: step.lifecycle.state,
      audioStatus: this.#options.audio.status,
      seed: step.seed,
      difficulty: step.difficulty,
      frame: step.frame,
      droppedTicksTotal: step.droppedTicksTotal,
      notes: [...sparkNotes, ...this.#assetNotes],
    });
  }

  /** Core の error、runtime の fatal、view pool の枯渇で scene を止めたか。止めた scene は content の hot reload でも再開しない。 */
  get halted(): boolean {
    return this.#halted;
  }

  /**
   * content の hot reload で asset manifest の sprite の path が変わったとき、その texture を読み直して表示中の view に当て直す。stage は
   * 続ける。読み込みの間も表示中の view が古い texture を描けるよう、一時的な key で読み込み、すべて読めたら古い texture と入れ替える。
   * 読めない sprite があれば古い texture のまま `done(false)` を呼ぶ（呼び出し側は page を読み込み直す）。view をまだ作っていないか、
   * scene が止まっていれば読み込まずに false を返す。起動時に読めずに fallback を使っていた sprite も、読み直せれば fallback をやめて
   * その sprite 自身の texture を当て、debug HUD の fallback の注記も消す。
   */
  reloadTextures(requests: readonly AssetLoadRequest[], done: (ok: boolean) => void): boolean {
    const views = this.#views;
    const data = this.#data;
    if (!views || !data || this.#halted) {
      return false;
    }
    this.#textureReloads += 1;
    const temporaryKeys = requests.map((request) => `${request.key}#hot-reload-${this.#textureReloads}`);
    requests.forEach((request, index) => {
      if (request.format === "svg") {
        addScaledSvgFile(this.load, temporaryKeys[index]!, request.url, request.rasterScale);
      } else {
        this.load.image(temporaryKeys[index]!, request.url);
      }
    });
    this.load.once(Loader.Events.COMPLETE, () => {
      if (!temporaryKeys.every((key) => this.textures.exists(key))) {
        for (const key of temporaryKeys.filter((temporary) => this.textures.exists(temporary))) {
          this.textures.remove(key);
        }
        done(false);
        return;
      }
      requests.forEach((request, index) => {
        if (this.textures.exists(request.key)) {
          this.textures.remove(request.key);
        }
        this.textures.renameTexture(temporaryKeys[index]!, request.key);
      });
      const reloadedKeys = requests.map((request) => request.key);
      reloadedKeys.forEach((key) => this.#reloadedAssetKeys.add(key));
      this.#textures = retargetReloadedTextures(this.#textures, data.definitionAssets, reloadedKeys);
      views.refreshTextures(this.#textures);
      this.#assetNotes = data.assetEvents
        .filter((event) => event.type === "assetFallbackUsed" && !this.#reloadedAssetKeys.has(event.assetKey))
        .map(describeRuntimeEvent);
      done(true);
    });
    this.load.start();
    return true;
  }

  /** Core の error や runtime の fatal で scene を止め、HUD に出す。Phase 2A は dev と本番のどちらも止める。 */
  #halt(title: string, lines: readonly string[]): void {
    this.#halted = true;
    this.#options.audio.stop();
    this.#options.hud.showError(title, lines);
  }

  #listenToBrowser(): void {
    const { shell, audio } = this.#options;
    const unlock = () => audio.unlock();
    const onKey = (event: KeyboardEvent): void => {
      // Preview の panel の入力欄へ打つ key は game の入力にしない。keyup は押したままの key が残らないよう受け、Meta 付きの keydown も
      // 受ける（macOS は Meta を押している間の keyup を送らないので、入力 adapter が keyup まで key を無視する）。入力欄の既定動作
      // （Space で checkbox を切り替えるなど）は止めない。
      const formField = isFormField(event.target);
      if (event.type === "keydown" && !event.metaKey && formField) {
        return;
      }
      if (event.type === "keydown" && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
        audio.unlock();
        if (event.code === "KeyM") audio.toggleMute();
      }
      if (shell.handleKeyEvent(event) && !formField) {
        event.preventDefault();
      }
    };
    const onBlur = (): void => {
      audio.paused = true;
      shell.loseFocus();
    };
    const onFocus = (): void => {
      shell.regainFocus();
    };
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        onBlur();
      } else if (document.hasFocus()) {
        shell.regainFocus();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const removeListeners = (): void => {
      audio.stop();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    // scene の停止は SHUTDOWN、game の破棄は SHUTDOWN を経ず DESTROY だけを出すため、両方で外す。
    this.events.once(Scenes.Events.SHUTDOWN, removeListeners);
    this.events.once(Scenes.Events.DESTROY, removeListeners);
  }
}

function isFormField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));
}
