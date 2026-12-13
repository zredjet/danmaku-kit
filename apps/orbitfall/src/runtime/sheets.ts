/** 余白なし、左上から行優先。step は 60 Hz の描画時計で 1 コマを表示する長さ。 */
export const sheets = {
  hit: { width: 64, height: 64, columns: 4, frames: 8, step: 1 },
  burst: { width: 96, height: 96, columns: 4, frames: 12, step: 2 },
  boss: { width: 224, height: 224, columns: 5, frames: 20, step: 2.5 },
  bomb: { width: 224, height: 224, columns: 4, frames: 16, step: 2 },
  jet: { width: 32, height: 48, columns: 4, frames: 8, step: 2 },
} as const;

export type Sheet = keyof typeof sheets;
