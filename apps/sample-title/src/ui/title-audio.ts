import { resolveLoadedAssets, type AudioLoadRequest } from "../runtime/assets/asset-loading.ts";
import type { AudioPort } from "../runtime/audio/audio-status.ts";
import { describeRuntimeEvent } from "../runtime/runtime-event.ts";
import { SoundBank } from "./sound-bank.ts";
import { decodeAudioAssets } from "./web-audio.ts";

/** サンプルの既定の割り当て。manifest にない se.* キーは鳴らさない。 */
export class TitleAudio implements AudioPort {
  #buffers: ReadonlyMap<string, AudioBuffer> = new Map();
  #bank?: SoundBank;

  async preload(requests: readonly AudioLoadRequest[]): Promise<ReadonlyMap<string, string>> {
    const decoded = await decodeAudioAssets(requests);
    this.#buffers = decoded.buffers;
    return decoded.failures;
  }

  ready(keys: ReadonlyMap<string, string>): void {
    this.#bank = new SoundBank(resolveLoadedAssets(keys, this.#buffers), (event) => {
      console.warn("[sample-title] " + describeRuntimeEvent(event));
    });
  }

  get status() { return this.#bank?.status ?? "muted"; }
  unlock(): void { this.#bank?.unlock(); }
  stop(): void { this.#bank?.stop(); }

  toggleMute(): void {
    if (this.#bank) this.#bank.muted = !this.#bank.muted;
  }

  set paused(value: boolean) {
    if (this.#bank && this.#bank.paused !== value) this.#bank.paused = value;
  }

  observe(events: Parameters<AudioPort["observe"]>[0]): void {
    const bank = this.#bank;
    if (!bank?.available) return;
    const boss = events.find((event) => event.type === "bossDefeated");
    for (const event of events) {
      switch (event.type) {
        case "stageStarted": bank.play("launch"); break;
        case "playerShotsSpawnedBatch": bank.play("shot"); break;
        case "bombUsed": bank.play("bomb"); break;
        case "playerHit": bank.play("damage"); break;
        case "bossWarning": bank.play("warning"); break;
        case "stageCleared": bank.play("clear"); break;
        case "entityDestroyed":
          if (event.entityKind === "playerShot") bank.play("hit");
          if (event.entityKind === "enemy") bank.play(boss?.entityId === event.entityId ? "boss" : "burst");
          break;
      }
    }
  }
}
