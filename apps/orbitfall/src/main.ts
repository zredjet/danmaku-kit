import { createDanmakuCore, type InputFrame } from "@danmaku-kit/core";
import { bombFeature } from "@danmaku-kit/core/features/bomb";
import { bossFeature } from "@danmaku-kit/core/features/boss";
import { grazeFeature } from "@danmaku-kit/core/features/graze";
import definition, { assetManifest, embeddedAssets } from "virtual:sample-title/game-definition";
import { planAssetLoads, resolveAssetLoadResults, resolveLoadedAssets } from "../../sample-title/src/runtime/assets/asset-loading.ts";
import { resolveEffectSheets } from "../../sample-title/src/runtime/assets/effect-sheet.ts";
import { describeRuntimeEvent, type RuntimeEvent } from "../../sample-title/src/runtime/runtime-event.ts";
import { collectDefinitionAssets, resolveDefinitionTextures } from "../../sample-title/src/runtime/view/definition-assets.ts";
import { decodeAudioAssets } from "../../sample-title/src/ui/web-audio.ts";
import { SoundBank } from "../../sample-title/src/ui/sound-bank.ts";
import { installDebug } from "./debug/flight.ts";
import { Effects } from "./runtime/effects.ts";
import { Flight, unwrap } from "./runtime/flight.ts";
import { Controls } from "./ui/controls.ts";
import { Display, find, type Action, type Screen } from "./ui/display.ts";
import gameStyle from "./ui/game.css?inline";
import menuStyle from "./ui/menu.css?inline";
import { Field, loadImages } from "./view/field.ts";

function fail(error: unknown): void {
  find("#app").hidden = true;
  find("#boot").hidden = false;
  find("#boot").textContent = "ORBITFALL　" + String(error);
}

async function start(): Promise<void> {
  const style = document.createElement("style");
  style.textContent = menuStyle + gameStyle;
  document.head.append(style);
  const core = createDanmakuCore({ features: [bombFeature, grazeFeature, bossFeature] });
  const game = unwrap(core.load(definition));
  const plan = planAssetLoads(assetManifest, import.meta.env.BASE_URL, 1, embeddedAssets);
  const [graphics, sounds] = await Promise.all([
    loadImages(assetManifest, plan.requests),
    decodeAudioAssets(plan.audioRequests),
  ]);
  const outcome = resolveAssetLoadResults(assetManifest, new Map([
    ...plan.notLoaded, ...graphics.failures, ...sounds.failures,
  ]));
  const report = (event: RuntimeEvent) => console.warn("[orbitfall] " + describeRuntimeEvent(event));
  outcome.events.forEach(report);
  if (!outcome.ok) throw new Error(outcome.events.map(describeRuntimeEvent).join("\n"));
  const textures = resolveDefinitionTextures(collectDefinitionAssets(definition), outcome.loadedKeys);
  if (!textures.ok) throw new Error("Missing sprites: " + textures.missingAssets.join(", "));
  const images = resolveLoadedAssets(outcome.loadedKeys, graphics.images);
  const audio = new SoundBank(resolveLoadedAssets(outcome.loadedKeys, sounds.buffers), report);
  const sheets = resolveEffectSheets(assetManifest, outcome.loadedKeys);
  const canvas = document.querySelector("canvas")!;
  let dirty = true;
  const field = new Field(canvas, images, definition, () => { dirty = true; }, sheets);
  const input = new Controls(canvas, definition, core.simulation,
    () => screen === "playing" && !flight?.replaying ? flight : undefined);
  const display = new Display(images, select, () => audio.play("select"));
  const stepMs = 1000 / core.simulation.ticksPerSecond;
  let screen: Screen = "title";
  let flight: Flight | undefined;
  let lastResult: Flight | undefined;
  let effects = new Effects(sheets);
  let ending = 0;
  let previous = performance.now();
  let elapsed = 0;
  let manual = false;

  function show(next: Screen): void {
    screen = next;
    input.reset();
    elapsed = 0;
    previous = performance.now();
    if (next === "title" || next === "practice" || next === "guide") {
      flight = lastResult = undefined;
    }
    audio.paused = next === "paused" || document.hidden;
    display.show(screen, flight);
    dirty = true;
  }

  function launch(run: Flight): void {
    if (!run.replaying) lastResult = undefined;
    flight = run;
    effects = new Effects(sheets);
    audio.stop();
    show("playing");
    audio.play("launch");
  }

  function select(action: Action): void {
    audio.unlock();
    switch (action) {
      case "resume": show("playing"); break;
      case "campaign": launch(new Flight(game, definition, "campaign")); return;
      case "retry": launch(flight!.retry()); return;
      case "next": launch(flight!.next()); return;
      case "replay": launch(lastResult!.replay()); return;
      case "result":
        flight = lastResult;
        effects = new Effects(sheets);
        show("result");
        break;
      case "practice": case "title": case "guide": show(action); break;
      default: launch(new Flight(game, definition, "practice", action)); return;
    }
    audio.play("select");
  }

  function toggleSound(): void {
    if (!audio.available) return;
    audio.unlock();
    audio.muted = !audio.muted;
    find("#audio").setAttribute("aria-pressed", String(!audio.muted));
    find("#audio b").textContent = audio.muted ? "OFF" : "ON";
    audio.play("select");
  }

  function key(event: KeyboardEvent): void {
    const code = event.code;
    if (event.metaKey || event.altKey || event.ctrlKey) {
      input.reset();
      return;
    }
    if (screen === "playing" && input.keys.handleKeyEvent(event)) {
      event.preventDefault();
      input.keys.takeUiInput();
    }
    if (event.type !== "keydown" || event.repeat) return;
    audio.unlock();
    if (code === "KeyM") return toggleSound();
    if (screen === "ending") return;
    if (code === "Escape" || code === "KeyP") {
      if (screen === "playing") show("paused");
      else if (screen === "paused") show("playing");
      else if (code === "Escape" && screen !== "title") select("title");
      return;
    }
    if (screen === "playing") return;
    if (code === "ArrowDown" || code === "ArrowUp") {
      event.preventDefault();
      display.move(code === "ArrowDown" ? 1 : -1);
    } else if (code === "Enter" || code === "Space" || code === "KeyZ") {
      if (event.target === find("#audio") && code !== "KeyZ") return;
      event.preventDefault();
      display.confirm();
    } else if (screen === "result" && code === "KeyV") {
      select("replay");
    }
  }

  function pause(): void {
    if (screen === "playing") show("paused");
  }

  function step(command?: InputFrame): void {
    dirty = true;
    effects.update();
    if (screen === "ending") {
      if (--ending === 0) {
        if (flight!.cleared) audio.play("clear");
        if (!flight!.replaying) lastResult = flight;
        flight = lastResult;
        show("result");
      }
    } else if (screen === "playing" && flight) {
      const frame = flight.advance(command ?? input.sample(flight));
      effects.collect(flight, frame, (cue) => audio.play(cue));
      if (frame.state.status !== "playing") {
        ending = flight.cleared ? 56 : 32;
        show("ending");
      }
    }
  }

  function render(): void {
    dirty = false;
    if (!flight) return;
    field.draw(flight, effects);
    display.hud(flight);
  }

  function animate(now: number): void {
    try {
      const playing = screen === "playing" || screen === "ending";
      if (playing && !manual) {
        elapsed += Math.min(100, Math.max(0, now - previous));
        while (elapsed >= stepMs) {
          elapsed -= stepMs;
          step();
        }
      }
      previous = now;
      if (dirty) render();
      requestAnimationFrame(animate);
    } catch (error) {
      fail(error);
    }
  }

  window.addEventListener("keydown", key);
  window.addEventListener("keyup", key);
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
    audio.paused = document.hidden || screen === "paused";
  });
  if (!audio.available) {
    find("#audio").setAttribute("aria-pressed", "false");
    find("#audio b").textContent = "OFF";
    find("#audio").setAttribute("disabled", "");
  }
  find("#pause").onclick = pause;
  find("#audio").onclick = () => {
    toggleSound();
    find("#audio").blur();
  };
  find("#boot").hidden = true;
  find("#app").hidden = false;
  show("title");
  if (import.meta.env.MODE !== "production") {
    installDebug(() => ({ screen, flight, effects, sound: audio.available, audioStatus: audio.status }), (commands) => {
      manual = commands !== null;
      if (commands) for (const command of commands) step(command);
      render();
    });
    import.meta.hot?.on("sample-title:content-update", () => location.reload());
  }
  requestAnimationFrame(animate);
}

void start().catch(fail);
