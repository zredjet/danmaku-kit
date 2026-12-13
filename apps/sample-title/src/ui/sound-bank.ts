import type { RuntimeEvent } from "../runtime/runtime-event.ts";
import { WebAudioBank } from "./web-audio.ts";

/** 同じ描画フレームに集中した音をまとめる最短間隔（秒）。通常の 50 ms ごとの連射は通す。 */
function sound(key: string, interval: number, waitMs = 70) {
  return { key: `se.${key}`, interval, level: 0.72, waitMs };
}

const sounds = {
  shot: sound("shot", 0.029),
  hit: sound("hit", 0.039),
  burst: sound("burst", 0.063),
  damage: sound("damage", 0.25),
  bomb: sound("bomb", 0.38),
  warning: sound("warning", 0.5),
  clear: sound("clear", 1.2),
  launch: sound("launch", 0.7, 250),
  boss: sound("boss", 0.9),
  select: sound("select", 0.075, 250),
};

export type Cue = keyof typeof sounds;

export class SoundBank extends WebAudioBank<Cue> {
  constructor(buffers: ReadonlyMap<string, AudioBuffer>, report?: (event: RuntimeEvent) => void) {
    super(buffers, sounds, report);
  }
}
