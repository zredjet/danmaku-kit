/** 同じ描画フレームに集中した音をまとめる最短間隔（秒）。通常の 50 ms ごとの連射は通す。 */
const INTERVAL = {
  shot: 0.029, hit: 0.039, burst: 0.063, damage: 0.25, bomb: 0.38,
  warning: 0.5, clear: 1.2, launch: 0.7, boss: 0.9, select: 0.075,
} as const;

export type Cue = keyof typeof INTERVAL;

const LEVEL = 0.72;
const FADE_SECONDS = 0.006;

/** 演出用の時計と音声だけを扱う。読み込めなかった素材はその音だけ省略する。 */
export class SoundBank {
  readonly #buffers = new Map<Cue, AudioBuffer>();
  readonly #voices = new Map<AudioBufferSourceNode, GainNode>();
  readonly #last = new Map<Cue, number>();
  readonly #pending = new Map<Cue, number>();
  #context: AudioContext | null = null;
  #muted = false;
  #failed = false;

  constructor(urls: ReadonlyMap<string, string>) {
    if (typeof AudioContext === "undefined") {
      return;
    }
    // デバイスを開く前に、出力のない context で各 WAV を並列に復号しておく。
    try {
      const decoder = new OfflineAudioContext(2, 1, 32_000);
      for (const cue of Object.keys(INTERVAL) as Cue[]) {
        const url = urls.get(`se.${cue}`);
        if (url) {
          void this.#load(decoder, cue, url);
        }
      }
    } catch {
      this.#failed = true;
    }
  }

  get available(): boolean {
    return !this.#failed && this.#buffers.size > 0 && this.#context?.state !== "closed";
  }

  get muted(): boolean {
    return this.#muted;
  }

  set muted(value: boolean) {
    this.#muted = value;
    if (value) {
      this.stop();
    }
  }

  /** キーやポインターのユーザー操作中に呼び、ブラウザが停止した音声も再開する。 */
  unlock(): void {
    if (this.#failed || typeof AudioContext === "undefined") {
      return;
    }
    try {
      if (!this.#context || this.#context.state === "closed") {
        this.#context = new AudioContext({ latencyHint: "interactive" });
      }
      if (this.#context.state !== "running") {
        void this.#context.resume().then(() => this.#flush(), () => this.#pending.clear());
      }
    } catch {
      this.#failed = true;
    }
  }

  play(cue: Cue): void {
    const context = this.#context;
    if (this.#muted || !context || this.#failed) {
      return;
    }
    const buffer = this.#buffers.get(cue);
    if (!buffer || context.state !== "running") {
      // 初回の操作と復号・再開が重なったときだけ待つ。連射音を後からまとめて鳴らさない。
      this.#pending.set(cue, performance.now() + (cue === "launch" || cue === "select" ? 250 : 70));
      return;
    }
    const now = context.currentTime;
    if (now - (this.#last.get(cue) ?? -Infinity) < INTERVAL[cue]) {
      return;
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = LEVEL;
    source.connect(gain).connect(context.destination);
    source.onended = () => {
      this.#voices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    source.start();
    this.#last.set(cue, now);
    this.#voices.set(source, gain);
  }

  /** pause や消音の直前に鳴っていた音を短くフェードし、再開後に持ち越さない。 */
  stop(): void {
    this.#pending.clear();
    this.#last.clear();
    const now = this.#context?.currentTime ?? 0;
    for (const [source, gain] of this.#voices) {
      gain.gain.setValueAtTime(LEVEL, now);
      gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
      source.stop(now + FADE_SECONDS);
    }
    this.#voices.clear();
  }

  async #load(decoder: OfflineAudioContext, cue: Cue, url: string): Promise<void> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        return;
      }
      this.#buffers.set(cue, await decoder.decodeAudioData(await response.arrayBuffer()));
      this.#flush();
    } catch {
      // 読み込み・復号の失敗でゲームの起動やほかの音を止めない。
    }
  }

  #flush(): void {
    if (this.#context?.state !== "running") {
      return;
    }
    for (const [cue, deadline] of this.#pending) {
      if (performance.now() > deadline) {
        this.#pending.delete(cue);
      } else if (this.#buffers.has(cue)) {
        this.#pending.delete(cue);
        this.play(cue);
      }
    }
  }
}
