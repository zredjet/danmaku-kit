import type { AssetManifest, EffectSheet } from "./asset-manifest.ts";

/** 画像と同じ元キーで引き、実際に読み込んだ代替先のコマ寸法や基準点を使う。省略した画像の設定は残さない。 */
export function resolveEffectSheets(
  manifest: AssetManifest,
  loadedKeys?: ReadonlyMap<string, string>,
): ReadonlyMap<string, EffectSheet> {
  const sheets = new Map<string, EffectSheet>();
  for (const [key, entry] of Object.entries(manifest.assets)) {
    if (entry.type !== "effect") continue;
    const actual = loadedKeys ? loadedKeys.get(key) : key;
    const sheet = actual === undefined ? undefined : manifest.assets[actual]?.sheet;
    if (sheet) sheets.set(key, sheet);
  }
  return sheets;
}

/** 余白・コマ間隔なし。最終行だけ右側に未使用のコマがあってよい。 */
export function matchesSheetSize(sheet: EffectSheet, width: number, height: number): boolean {
  return width === sheet.width * sheet.columns && height === sheet.height * Math.ceil(sheet.frames / sheet.columns);
}

/** 60 Hz の表示用の時計で 1 周に要する tick 数。コマごとの長さは丸めない。 */
export function effectSheetTicks(sheet: EffectSheet): number {
  return Math.ceil(sheet.frames * 60 / sheet.fps);
}

/** 行優先の 0 始まり。ループしないものは終了時に null を返す。 */
export function effectFrameAt(sheet: EffectSheet, ageTicks: number): number | null {
  if (!Number.isFinite(ageTicks) || ageTicks < 0) return null;
  const frame = Math.floor(ageTicks * sheet.fps / 60);
  return sheet.loop ? frame % sheet.frames : frame < sheet.frames ? frame : null;
}
