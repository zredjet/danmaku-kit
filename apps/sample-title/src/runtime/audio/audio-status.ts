import type { GameEvent } from "@danmaku-kit/core";
import type { AudioLoadRequest } from "../assets/asset-loading.ts";

/** audio adapter の状態（design 18 / 21.5 の `audioStatus`）。 */
export type AudioStatus = "muted" | "suspended" | "running" | "error";

export interface AudioPort {
  readonly status: AudioStatus;
  preload(requests: readonly AudioLoadRequest[]): Promise<ReadonlyMap<string, string>>;
  ready(loadedKeys: ReadonlyMap<string, string>): void;
  unlock(): void;
  toggleMute(): void;
  paused: boolean;
  stop(): void;
  observe(events: readonly GameEvent[]): void;
}
