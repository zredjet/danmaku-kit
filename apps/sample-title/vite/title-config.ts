import { fileURLToPath } from "node:url";

import type { UserConfig } from "vite";

import { sampleTitleContentPlugin } from "./content-plugin.ts";
import { fileLaunchPlugin, sampleTitleEntryPlugin } from "./html-entry.ts";

/** エントリーと描画は共通。各タイトルの設定、画像、出力先はそのタイトルのディレクトリ内に閉じる。 */
export function titleConfig(directory: URL, title: string): UserConfig {
  const fromTitle = (relative: string) => fileURLToPath(new URL(relative, directory));
  const outDir = fromTitle("dist");
  return {
    root: fileURLToPath(new URL("../", import.meta.url)),
    publicDir: fromTitle("public/"),
    plugins: [
      {
        name: "title-output",
        config(config) {
          // 共通エントリー外のタイトルも既定の dist だけを掃除する。任意の --outDir には適用しない。
          if (config.build?.outDir === outDir && config.build.emptyOutDir === undefined) {
            return { build: { emptyOutDir: true } };
          }
          return undefined;
        },
      },
      sampleTitleEntryPlugin(title),
      fileLaunchPlugin(),
      sampleTitleContentPlugin({
        gameDefinitionPath: fromTitle("config/game-definition.yaml"),
        contentRoot: fromTitle("content/"),
      }),
    ],
    build: {
      outDir,
      // Phaser 4 本体だけで minify 後に約 1.4 MB の chunk になる。
      chunkSizeWarningLimit: 1_600,
    },
  };
}
