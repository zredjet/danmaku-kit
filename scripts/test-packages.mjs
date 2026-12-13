import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, cp, lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const cwd = await mkdtemp(path.join(tmpdir(), "danmaku-consumer-"));
const run = (args) => execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

try {
  const tarballs = [];
  for (const directory of ["packages/core", "tools/validate-content"]) {
    const { name, version } = await readJson(path.join(root, directory, "package.json"));
    tarballs.push(path.join(root, "dist/packages", `${name.slice(1).replace("/", "-")}-${version}.tgz`));
  }
  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  // yaml も npm ci 済みのものをコピーする。空の npm cache で registry なしでも動く。
  run([process.env.npm_execpath, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
    "--install-links", "--cache", path.join(cwd, "cache"), ...tarballs, path.join(root, "node_modules/yaml")]);

  for (const name of ["core", "validate-content"]) {
    const installed = path.join(cwd, "node_modules/@danmaku-kit", name);
    assert.equal((await lstat(installed)).isSymbolicLink(), false);
    const files = await readdir(installed, { recursive: true });
    const forbidden = /(^|[/\\])(src|test-support|testing|apps)([/\\]|$)|\.test\.|(?<!\.d)\.ts$|\.ya?ml$|\.svg$/;
    assert.deepEqual(files.filter((file) => forbidden.test(file)), []);
  }
  for (const title of ["sample-title", "lumen-tide"]) {
    for (const dir of ["config", "content"]) {
      await cp(path.join(root, "apps", title, dir), path.join(cwd, title, dir), { recursive: true });
    }
  }
  await copyFile(path.join(root, "scripts/package-consumer.mts"), path.join(cwd, "consumer.mts"));
  run([fileURLToPath(import.meta.resolve("typescript/bin/tsc")), "--strict", "--module", "nodenext", "--target", "es2024",
    "--lib", "es2024", "--noUncheckedIndexedAccess", "consumer.mts"]);
  run(["consumer.mjs"]);
  await checkCli();
  console.log("Installed Core and validate-content passed external TypeScript, runtime and CLI checks.");
} finally {
  await rm(cwd, { recursive: true, force: true });
}

async function checkCli() {
  const pkg = await readJson(path.join(cwd, "node_modules/@danmaku-kit/validate-content/package.json"));
  function cli(args, status) {
    // POSIX では bin の symlink・実行権・shebang まで検査する。
    const [executable, ...argv] = process.platform === "win32"
      ? [process.execPath, path.join(cwd, "node_modules/@danmaku-kit/validate-content", pkg.bin["validate-content"]), ...args]
      : [path.join(cwd, "node_modules/.bin/validate-content"), ...args];
    const result = spawnSync(executable, argv, { cwd, encoding: "utf8" });
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stderr + result.stdout);
    assert.equal(result.stderr, "");
    return result.stdout;
  }
  assert.equal(cli(["--version"], 0), pkg.version + "\n");
  assert.match(cli(["-h"], 0), /Usage: validate-content/);
  const args = ["--game-definition", "lumen-tide/config/game-definition.yaml", "--content-root", "lumen-tide/content", "--format", "json"];
  assert.deepEqual(JSON.parse(cli(args, 0)).diagnostics, []);
  await writeFile(path.join(cwd, args[1]), "schemaVersion: [\n");
  assert.equal(JSON.parse(cli(args, 1)).ok, false);
  assert.equal(JSON.parse(cli(["--format", "json"], 2)).diagnostics[0].code, "tool.invalidArguments");
}
