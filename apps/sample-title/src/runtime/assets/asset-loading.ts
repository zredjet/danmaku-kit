import type { RuntimeEvent } from "../runtime-event.ts";
import { resolveAssetUrl } from "./asset-manifest.ts";
import type { AssetManifest, AssetManifestEntry } from "./asset-manifest.ts";

/** loading の asset の状態。`error` は stage を始められない失敗（required の asset など）。 */
export type AssetStatus = "loading" | "ready" | "error";

/**
 * loading で読み込む画像 1 つ。`format` は Phaser の loader の選び分けに使う。
 *
 * `rasterScale` は texture の画素数と、内部解像度で描く大きさの比。SVG は canvas を描く解像度に合わせて拡大して rasterize し、
 * 描画では `1 / rasterScale` 倍して内部解像度の大きさに戻す。ビットマップ画像は元の画素のまま（1）。
 */
export type AssetLoadRequest = Readonly<{
  key: string;
  url: string;
  format: "svg" | "image";
  rasterScale: number;
}>;

/** 出力デバイスを開く前に復号する WAV。 */
export type AudioLoadRequest = Readonly<{ key: string; url: string }>;

/** 読み込み計画。`notLoaded` は未対応の asset と理由で、読み込み失敗と同じ規則で扱う。 */
export type AssetLoadPlan = Readonly<{
  requests: readonly AssetLoadRequest[];
  audioRequests: readonly AudioLoadRequest[];
  notLoaded: ReadonlyMap<string, string>;
}>;

/** 読み込み結果。`ok` なら asset key から、実際に使う読み込み済みの key（fallback を含む）を引ける。 */
export type AssetLoadOutcome =
  | Readonly<{ ok: true; loadedKeys: ReadonlyMap<string, string>; events: readonly RuntimeEvent[] }>
  | Readonly<{ ok: false; events: readonly RuntimeEvent[] }>;

/**
 * manifest から loading で読み込む asset を決める。
 *
 * Phaser / Canvas 2D が読む sprite と effect の画像、Web Audio が読む WAV を分ける。
 * 埋め込みの data URL を使う場合も元の path で形式を判定する。
 */
export function planAssetLoads(
  manifest: AssetManifest,
  baseUrl: string,
  svgRasterScale = 1,
  embeddedAssets?: ReadonlyMap<string, string>,
): AssetLoadPlan {
  const requests: AssetLoadRequest[] = [];
  const audioRequests: AudioLoadRequest[] = [];
  const notLoaded = new Map<string, string>();
  for (const [key, entry] of sortedEntries(manifest)) {
    const url = embeddedAssets?.get(entry.path) ?? resolveAssetUrl(baseUrl, entry.path);
    const path = entry.path.toLowerCase();
    if (entry.type === "sprite" || (entry.type === "effect" && entry.sheet)) {
      const svg = path.endsWith(".svg");
      requests.push(Object.freeze({
        key,
        url,
        format: svg ? "svg" : "image",
        rasterScale: svg ? svgRasterScale : 1,
      }));
    } else if (entry.type === "audio" && path.endsWith(".wav")) {
      audioRequests.push(Object.freeze({ key, url }));
    } else if (entry.type === "audio") {
      notLoaded.set(key, "only WAV audio is supported");
    } else if (entry.type === "effect") {
      notLoaded.set(key, "effect requires a PNG sheet");
    } else {
      notLoaded.set(key, `asset type ${entry.type} is not supported yet`);
    }
  }
  return Object.freeze({ requests: Object.freeze(requests), audioRequests: Object.freeze(audioRequests), notLoaded });
}

/**
 * 読み込めなかった asset に design 17 の規則を当て、stage を始められるかと、asset ごとに使う key を決める。
 *
 * `required: true` の失敗は開始を止める。`required: false` で fallback があれば、fallback が解決した key を使う。fallback がないか
 * 解決できなければ、audio / particle / effect と ui / decorative の画像は省略し、gameplay の sprite / atlas / tilemap は開始を止める。
 */
export function resolveAssetLoadResults(
  manifest: AssetManifest,
  failures: ReadonlyMap<string, string>,
): AssetLoadOutcome {
  const events: RuntimeEvent[] = [];
  const loadedKeys = new Map<string, string>();
  let blocked = false;
  for (const [key, entry] of sortedEntries(manifest)) {
    const reason = failures.get(key);
    if (reason === undefined) {
      loadedKeys.set(key, key);
      continue;
    }
    events.push(Object.freeze({ type: "assetLoadFailed", assetKey: key, reason }));
    if (entry.required) {
      blocked = true;
      continue;
    }
    const fallback = resolveFallback(manifest, failures, entry);
    if (fallback !== null) {
      events.push(Object.freeze({ type: "assetFallbackUsed", assetKey: key, fallbackKey: fallback }));
      if (!fallback.startsWith("runtime.")) {
        loadedKeys.set(key, fallback);
      }
    } else if (canSkip(entry)) {
      events.push(Object.freeze({ type: "assetLoadSkipped", assetKey: key, reason }));
    } else {
      blocked = true;
    }
  }
  return blocked
    ? Object.freeze({ ok: false, events: Object.freeze(events) })
    : Object.freeze({ ok: true, loadedKeys, events: Object.freeze(events) });
}

/** 実際の読み込み先で格納した画像や復号済み音声を、元のキーから引けるようにする。無音の built-in にはバッファを割り当てない。 */
export function resolveLoadedAssets<T>(
  loadedKeys: ReadonlyMap<string, string>,
  assets: ReadonlyMap<string, T>,
): ReadonlyMap<string, T> {
  const resolved = new Map<string, T>();
  for (const [key, target] of loadedKeys) {
    const asset = assets.get(target);
    if (asset !== undefined) resolved.set(key, asset);
  }
  return resolved;
}

/** fallback の連鎖をたどり、読み込めた asset か runtime built-in の key を返す。見つからなければ null。 */
function resolveFallback(
  manifest: AssetManifest,
  failures: ReadonlyMap<string, string>,
  entry: AssetManifestEntry,
): string | null {
  const visited = new Set<string>();
  let fallback = entry.fallback;
  while (fallback !== undefined && !visited.has(fallback)) {
    if (fallback.startsWith("runtime.") || !failures.has(fallback)) {
      return fallback;
    }
    visited.add(fallback);
    fallback = manifest.assets[fallback]?.fallback;
  }
  return null;
}

/** fallback のない optional asset を省略できるか（design 17 の表）。gameplay の画像は欠かせない。 */
function canSkip(entry: AssetManifestEntry): boolean {
  if (entry.type === "particle" || entry.type === "effect") {
    return true;
  }
  return entry.usage !== "gameplay";
}

/** manifest の entry を key の UTF-16 順に並べ、読み込みと event の順序を manifest の書き順に依存させない。 */
function sortedEntries(manifest: AssetManifest): [string, AssetManifestEntry][] {
  return Object.entries(manifest.assets).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}
