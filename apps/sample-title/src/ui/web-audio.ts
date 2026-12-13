import type { AudioLoadRequest } from "../runtime/assets/asset-loading.ts";
import type { AudioStatus } from "../runtime/audio/audio-status.ts";
import type { RuntimeEvent } from "../runtime/runtime-event.ts";

type DecodedAudio = Readonly<{
  buffers: ReadonlyMap<string, AudioBuffer>;
  failures: ReadonlyMap<string, string>;
}>;

/** 出力や再生許可に依存しない読み込み。同じ WAV を複数キーから参照しても復号は 1 回。 */
export async function decodeAudioAssets(requests: readonly AudioLoadRequest[]): Promise<DecodedAudio> {
  const failures = new Map<string, string>();
  const buffers = new Map<string, AudioBuffer>();
  if (!requests.length) return { buffers, failures };
  let decoder: OfflineAudioContext;
  try {
    decoder = new OfflineAudioContext(2, 1, 32_000);
  } catch (error) {
    for (const { key } of requests) failures.set(key, `WAV decoder unavailable: ${String(error)}`);
    return { buffers, failures };
  }

  const byUrl = new Map<string, Promise<AudioBuffer | string>>();
  await Promise.all(requests.map(async ({ key, url }) => {
    let pending = byUrl.get(url);
    if (!pending) {
      pending = decodeWav(decoder, url);
      byUrl.set(url, pending);
    }
    const result = await pending;
    if (typeof result === "string") failures.set(key, result);
    else buffers.set(key, result);
  }));
  return { buffers, failures };
}

async function decodeWav(decoder: OfflineAudioContext, url: string): Promise<AudioBuffer | string> {
  let data: ArrayBuffer;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return `WAV request failed (HTTP ${response.status})`;
    data = await response.arrayBuffer();
  } catch (error) {
    return `WAV request failed: ${String(error)}`;
  }
  try {
    return await decoder.decodeAudioData(data);
  } catch (error) {
    return `WAV decode failed: ${String(error)}`;
  }
}

/** 再生間隔は秒。再開を待つ上限はミリ秒で指定し、過ぎた音は鳴らさない。 */
type Sound = Readonly<{ key: string; level: number; interval: number; waitMs?: number }>;
type PlaybackFailure = Extract<RuntimeEvent, { type: "audioPlaybackFailed" }>;
const FADE_SECONDS = 0.006;

/** タイトルの音量・連射設定で復号済みの SE を鳴らす。実時間の時計だけを使い、ゲームの進行には関与しない。 */
export class WebAudioBank<Cue extends string> {
  readonly #buffers = new Map<Cue, AudioBuffer>();
  readonly #sounds: Readonly<Record<Cue, Sound>>;
  readonly #report: (event: PlaybackFailure) => void;
  readonly #voices = new Map<AudioBufferSourceNode, GainNode>();
  readonly #last = new Map<Cue, number>();
  readonly #pending = new Map<Cue, number>();
  #context: AudioContext | null = null;
  #muted = false;
  #paused = false;
  #failed = false;
  #unlocking = false;
  #attempt = 0;

  constructor(
    buffers: ReadonlyMap<string, AudioBuffer>,
    sounds: Readonly<Record<Cue, Sound>>,
    report: (event: PlaybackFailure) => void = () => {},
  ) {
    for (const cue of Object.keys(sounds) as Cue[]) {
      const buffer = buffers.get(sounds[cue].key);
      if (buffer) this.#buffers.set(cue, buffer);
    }
    this.#sounds = sounds;
    this.#report = report;
  }

  /** 素材の有無。出力の許可や一時停止の状態は status で区別する。 */
  get available(): boolean {
    return this.#buffers.size > 0;
  }

  get status(): AudioStatus {
    if (this.#muted || !this.available) return "muted";
    if (this.#failed || this.#context?.state === "closed") return "error";
    if (this.#paused || this.#context?.state !== "running") return "suspended";
    return "running";
  }

  get muted(): boolean {
    return this.#muted;
  }

  set muted(value: boolean) {
    this.#muted = value;
    if (value) this.stop();
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(value: boolean) {
    this.#paused = value;
    if (value) this.stop();
  }

  /** ユーザー操作中に呼ぶ。同じ入力処理内の重複を抑え、拒否・保留の後は次の操作で再試行する。 */
  unlock(): void {
    if (!this.available || this.#unlocking) return;
    this.#unlocking = true;
    queueMicrotask(() => { this.#unlocking = false; });
    const attempt = ++this.#attempt;
    this.#failed = false;
    try {
      if (!this.#context || this.#context.state === "closed") {
        this.stop();
        const context = new AudioContext({ latencyHint: "interactive" });
        this.#context = context;
        context.onstatechange = () => {
          if (context !== this.#context) return;
          if (context.state === "running") this.#flush();
          else this.stop();
        };
      }
      if (this.#context.state === "running") {
        this.#flush();
        return;
      }
      void this.#context.resume().then(
        () => { if (attempt === this.#attempt) this.#flush(); },
        (error: unknown) => { if (attempt === this.#attempt) this.#fail(error); },
      );
    } catch (error) {
      this.#fail(error);
    }
  }

  play(cue: Cue): void {
    const context = this.#context;
    if (!context || this.#muted || this.#paused || this.#failed) return;
    const buffer = this.#buffers.get(cue);
    if (!buffer) return;
    const sound = this.#sounds[cue];
    if (context.state !== "running") {
      this.#pending.set(cue, performance.now() + (sound.waitMs ?? 70));
      return;
    }
    const now = context.currentTime;
    if (now - (this.#last.get(cue) ?? -Infinity) < sound.interval) return;
    try {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = sound.level;
      source.connect(gain).connect(context.destination);
      source.onended = () => {
        this.#voices.delete(source);
        source.disconnect();
        gain.disconnect();
      };
      source.start();
      this.#last.set(cue, now);
      this.#voices.set(source, gain);
    } catch (error) {
      this.#fail(error);
    }
  }

  /** 一時停止・消音・画面遷移の前の音を再開後へ持ち越さない。 */
  stop(): void {
    this.#pending.clear();
    this.#last.clear();
    for (const [source, gain] of this.#voices) {
      if (source.context.state === "running") {
        const now = source.context.currentTime;
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
        source.stop(now + FADE_SECONDS);
      } else {
        gain.disconnect();
        source.stop();
      }
    }
    this.#voices.clear();
  }

  #fail(error: unknown): void {
    this.#failed = true;
    this.stop();
    this.#report({ type: "audioPlaybackFailed", reason: String(error) });
  }

  #flush(): void {
    if (this.#context?.state !== "running") return;
    for (const [cue, deadline] of this.#pending) {
      if (performance.now() <= deadline) this.play(cue);
    }
    this.#pending.clear();
  }
}
