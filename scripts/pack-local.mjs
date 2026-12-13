import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = path.join(root, "dist/packages");
const workspace = await mkdtemp(path.join(tmpdir(), "danmaku-pack-"));

try {
  await mkdir(destination, { recursive: true });
  await pack("packages/core", "docs/core-api.md");
  await pack("tools/validate-content", "docs/validate-content.md");
} finally {
  await rm(workspace, { recursive: true, force: true });
}

/** workspace の export map と bin が公開する入口から到達するものだけを JS と型定義にする。 */
async function pack(relative, guide) {
  const source = path.join(root, relative);
  const pkg = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
  const staging = path.join(workspace, path.basename(relative));
  const entries = [...Object.values(pkg.exports), ...Object.values(pkg.bin ?? {})];
  compile(source, entries, staging);
  for (const [key, file] of Object.entries(pkg.exports)) {
    pkg.exports[key] = { types: outputPath(file, ".d.ts"), import: outputPath(file, ".js") };
  }
  for (const [key, file] of Object.entries(pkg.bin ?? {})) {
    pkg.bin[key] = outputPath(file, ".js");
    await chmod(path.join(staging, pkg.bin[key]), 0o755);
  }
  // private を維持する。レジストリには送らず、ローカルインストール用の tarball を作る。
  await writeFile(path.join(staging, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  await copyFile(path.join(root, guide), path.join(staging, "README.md"));
  const json = execFileSync(process.execPath, [
    process.env.npm_execpath, "pack", "--offline", "--ignore-scripts", "--json",
    "--cache", path.join(workspace, "cache"), "--pack-destination", destination,
  ], { cwd: staging, encoding: "utf8" });
  const [packed] = JSON.parse(json);
  console.log(`${packed.filename} (${packed.entryCount} files)`);
}

function outputPath(file, extension) {
  if (!file.startsWith("./src/") || !file.endsWith(".ts")) {
    throw new Error(`Invalid workspace entry: ${file}`);
  }
  return "./dist/" + file.slice("./src/".length, -3) + extension;
}

function compile(source, entries, staging) {
  const configPath = ts.findConfigFile(source, ts.sys.fileExists);
  const config = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(error) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    },
  });
  const program = ts.createProgram(entries.map((file) => path.join(source, file)), {
    ...config.options,
    rootDir: path.join(source, "src"),
    outDir: path.join(staging, "dist"),
    noEmit: false,
    noEmitOnError: true,
    declaration: true,
    rewriteRelativeImportExtensions: true,
  });
  const result = program.emit();
  if (result.emitSkipped) {
    throw new Error(ts.formatDiagnostics(result.diagnostics, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => root,
      getNewLine: () => "\n",
    }));
  }
}
