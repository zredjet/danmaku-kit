import { fileURLToPath } from "node:url";
import { titleConfig } from "../sample-title/vite/title-config.ts";

const directory = new URL("./", import.meta.url);
const config = titleConfig(directory, "ORBITFALL");
export default ({ mode }: { mode: string }) => ({
  ...config,
  root: fileURLToPath(directory),
  // file: でも起動する単一スクリプトには背景、スプライト、効果音を含める。
  build: { ...config.build, chunkSizeWarningLimit: 15_000, copyPublicDir: mode !== "production" },
});
