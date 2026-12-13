import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { runValidateContentCli, type ValidateContentCliIo } from "./cli.ts";

test("validates a minimum split content tree through the real filesystem adapter", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  const capture = createIoCapture();

  const exitCode = await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath,
    "--content-root", fixture.contentRoot,
    "--format", "json",
  ], capture.io);

  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(capture.stdout()), {
    schemaVersion: "1",
    contentRoot: fixture.contentRoot,
    ok: true,
    diagnostics: [],
    summary: { errors: 0, warnings: 0, infos: 0 },
  });
  assert.equal(capture.stderr(), "");
});

test("maps a real cross-file reference failure back to its stage scalar", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.missing");
  const capture = createIoCapture();

  const exitCode = await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath,
    "--content-root", fixture.contentRoot,
    "--format", "json",
  ], capture.io);

  assert.equal(exitCode, 1);
  const output = JSON.parse(capture.stdout());
  assert.equal(output.diagnostics.length, 1);
  assert.deepEqual(output.diagnostics[0], {
    kind: "reference",
    code: "enemy.notFound",
    severity: "error",
    message: "Enemy not found: enemy.missing",
    path: path.join(fixture.contentRoot, "stages", "stage_01.yaml"),
    line: 8,
    column: 14,
    endLine: 8,
    endColumn: 27,
    referrerId: "stage.stage_01",
    targetId: "enemy.missing",
    schemaPath: "content.stages[0].timeline[0].action.enemy",
  });
});

test("maps a path segment constraint failure back to the segment scalar", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  await writeFile(path.join(fixture.contentRoot, "paths", "none.yaml"), [
    "id: path.none",
    "version: 1",
    "segments:",
    "  - type: velocity",
    "    duration: 30",
    "    velocity: { x: 0, y: 1 }",
    "  - type: velocity",
    "    duration: 0",
    "    velocity: { x: 0, y: 1 }",
    "",
  ].join("\n"), "utf8");
  const capture = createIoCapture();

  const exitCode = await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath,
    "--content-root", fixture.contentRoot,
    "--format", "json",
  ], capture.io);

  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(capture.stdout()).diagnostics, [{
    kind: "schema",
    code: "definition.invalidShape",
    severity: "error",
    message: "path.segments[].duration must be a positive integer",
    path: path.join(fixture.contentRoot, "paths", "none.yaml"),
    line: 8,
    column: 15,
    endLine: 8,
    endColumn: 16,
    schemaPath: "content.paths[0].segments[1].duration",
    sourceId: "path.none",
  }]);
});

test("reports a disabled graze field and maps an invalid radius to the player YAML scalar", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  const playerPath = path.join(fixture.contentRoot, "players", "default.yaml");
  await appendFile(playerPath, "graze:\n  radius: 3\n  oncePerBullet: false\n", "utf8");
  const args = [
    "--game-definition", fixture.gameDefinitionPath,
    "--content-root", fixture.contentRoot,
    "--format", "json",
  ];
  const disabled = createIoCapture();
  assert.equal(await runValidateContentCli(args, disabled.io), 1);
  assert.deepEqual(JSON.parse(disabled.stdout()).diagnostics, [{
    kind: "featureGate",
    code: "feature.disabled",
    severity: "error",
    message: "player.graze requires the graze feature in enabledFeatures",
    sourceId: "player.default",
    schemaPath: "content.players[0].graze",
  }]);

  const config = await readFile(fixture.gameDefinitionPath, "utf8");
  await writeFile(fixture.gameDefinitionPath, config.replace("enabledFeatures: []", "enabledFeatures: [graze]"), "utf8");
  const enabled = createIoCapture();
  assert.equal(await runValidateContentCli(args, enabled.io), 1);
  assert.deepEqual(JSON.parse(enabled.stdout()).diagnostics, [{
    kind: "schema",
    code: "definition.invalidShape",
    severity: "error",
    message: "player.graze.radius must be a finite number greater than player.collision.radius",
    path: playerPath,
    line: 9,
    column: 11,
    endLine: 9,
    endColumn: 12,
    sourceId: "player.default",
    schemaPath: "content.players[0].graze.radius",
  }]);
});

test("locates a missing boss phase pattern in the stage YAML", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  const source = await readFile(fixture.gameDefinitionPath, "utf8");
  await writeFile(fixture.gameDefinitionPath, source.replace("enabledFeatures: []", "enabledFeatures: [boss]"));
  const stage = path.join(fixture.contentRoot, "stages", "stage_01.yaml");
  await appendFile(stage, [
    "boss:",
    "  enemy: enemy.scout",
    "  warningTicks: 30",
    "  phases:",
    "    - id: final",
    "      hpTo: 0",
    "      pattern: pattern.missing",
  ].join("\n"));
  const capture = createIoCapture();
  assert.equal(await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath, "--content-root", fixture.contentRoot, "--format", "json",
  ], capture.io), 1);
  const { diagnostics } = JSON.parse(capture.stdout());
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, "pattern.notFound");
  assert.equal(diagnostics[0].schemaPath, "content.stages[0].boss.phases[0].pattern");
  assert.equal(diagnostics[0].referrerId, "stage.stage_01");
  assert.equal(diagnostics[0].path, stage);
  assert.equal(diagnostics[0].line, 18);
  assert.equal(diagnostics[0].column, 16);
});

test("locates new feature references in the game definition and the player YAML", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  await writeFile(fixture.gameDefinitionPath, [
    'schemaVersion: "1"',
    "enabledFeatures: [bomb, affinity, rank]",
    "defaultPlayerId: player.default",
    "contentVersion: example@content.1",
    "defaultAffinityRulesId: affinity.missing",
    "defaultRankRuleId: rank.missing",
  ].join("\n"));
  const playerPath = path.join(fixture.contentRoot, "players", "default.yaml");
  await appendFile(playerPath, "bomb:\n  definition: bomb.missing\ninitialAffinity: red\navailableAffinities: [red, blue]\n");
  const capture = createIoCapture();
  const exitCode = await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath,
    "--content-root", fixture.contentRoot,
    "--format", "json",
  ], capture.io);
  assert.equal(exitCode, 1);
  const output = JSON.parse(capture.stdout());
  assert.equal(output.diagnostics.length, 3);
  const expected = [
    ["affinity.notFound", "defaultAffinityRulesId", "affinity.missing", fixture.gameDefinitionPath, 5, "gameDefinition"],
    ["rank.notFound", "defaultRankRuleId", "rank.missing", fixture.gameDefinitionPath, 6, "gameDefinition"],
    ["bomb.notFound", "content.players[0].bomb.definition", "bomb.missing", playerPath, 9, "player.default"],
  ];
  for (const { code, kind, schemaPath, targetId, path, line, referrerId } of output.diagnostics) {
    assert.equal(kind, "reference");
    assert.deepEqual([code, schemaPath, targetId, path, line, referrerId], expected.find(([name]) => name === code));
  }
});

test("maps nested collection diagnostics to their files and preserves the rank modifier's source id", async (context) => {
  const fixture = await createTemporaryContent(context, "enemy.scout");
  await writeFile(fixture.gameDefinitionPath, [
    'schemaVersion: "1"',
    "enabledFeatures: [affinity, rank]",
    "defaultPlayerId: player.default",
    "contentVersion: example@content.1",
    "defaultAffinityRulesId: affinity.colors",
    "defaultRankRuleId: rank.default",
  ].join("\n"));
  await mkdir(path.join(fixture.contentRoot, "rank"));
  await mkdir(path.join(fixture.contentRoot, "affinities"));
  const colors = path.join(fixture.contentRoot, "affinities", "colors.yaml");
  await writeFile(colors, [
    "id: affinity.colors", "version: 1", "values: [blue, red]", "rules:",
    "  same: { playerBulletVsEnemy: normal, enemyBulletVsPlayer: absorb }",
    "  opposite: { playerBulletVsEnemy: damage_bonus, enemyBulletVsPlayer: damage }",
    "  switch:", "    cooldownTicks: 0", "    keepsShotBuffer: true",
  ].join("\n"));
  await writeFile(path.join(fixture.contentRoot, "rank", "default.yaml"), [
    "id: rank.default", "version: 1", "enabled: true", "initial: 1", "min: 0.8", "max: 1.5",
    "modifiers: { scoreGain: 0.01, playerDeath: -0.1, bombUse: 0 }",
    "appliesTo: { enemyHp: false, bulletSpeed: false, fireInterval: true }",
  ].join("\n"));
  const capture = createIoCapture();
  assert.equal(await runValidateContentCli([
    "--game-definition", fixture.gameDefinitionPath, "--content-root", fixture.contentRoot, "--format", "json",
  ], capture.io), 1);
  const { diagnostics } = JSON.parse(capture.stdout());
  assert.equal(diagnostics.length, 2);
  const schema = diagnostics.find((item: { kind: string }) => item.kind === "schema");
  assert.deepEqual([schema.code, schema.path, schema.line, schema.column, schema.sourceId, schema.schemaPath], [
    "definition.invalidShape", colors, 8, 20, "affinity.colors", "content.features.affinities[0].rules.switch.cooldownTicks",
  ]);
  const gate = diagnostics.find((item: { kind: string }) => item.kind === "featureGate");
  assert.deepEqual([gate.code, gate.sourceId, gate.schemaPath], [
    "feature.disabled", "rank.default", "content.features.rankRules[0].modifiers.bombUse",
  ]);
});

async function createTemporaryContent(
  context: Readonly<{ after: (callback: () => Promise<void>) => void }>,
  stageEnemyId: string,
): Promise<Readonly<{ gameDefinitionPath: string; contentRoot: string }>> {
  const root = await mkdtemp(path.join(tmpdir(), "validate-content-cli-"));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const contentRoot = path.join(root, "content");
  const gameDefinitionPath = path.join(root, "game-definition.yaml");
  const directories = ["assets", "players", "stages", "enemies", "bullets", "player-shots", "patterns", "paths"];
  await Promise.all(directories.map((directory) => mkdir(path.join(contentRoot, directory), { recursive: true })));

  const files: Readonly<Record<string, string>> = {
    [gameDefinitionPath]: [
      'schemaVersion: "1"',
      "enabledFeatures: []",
      "defaultPlayerId: player.default",
      "contentVersion: shooting-sample@content.1",
      "",
    ].join("\n"),
    [path.join(contentRoot, "assets", "manifest.yaml")]: [
      "version: 1",
      "assets:",
      "  player.default: { type: sprite, path: player.png, required: true, usage: gameplay }",
      "  enemy.scout: { type: sprite, path: enemy.png, required: true, usage: gameplay }",
      "  bullet.red_small: { type: sprite, path: bullet.png, required: true, usage: gameplay }",
      "  shot.player_basic: { type: sprite, path: shot.png, required: true, usage: gameplay }",
      "",
    ].join("\n"),
    [path.join(contentRoot, "players", "default.yaml")]: [
      "id: player.default",
      "version: 1",
      "asset: player.default",
      "movement: { speed: 4, focusSpeed: 1.8 }",
      "collision: { radius: 3 }",
      "life: { initialLives: 3, invincibleTicksAfterHit: 120 }",
      "shot: { definition: playerShot.basic }",
      "",
    ].join("\n"),
    [path.join(contentRoot, "stages", "stage_01.yaml")]: [
      "id: stage.stage_01",
      "version: 1",
      "difficulties: [normal]",
      "timeline:",
      "  - tick: 60",
      "    action:",
      "      type: spawnEnemy",
      `      enemy: ${stageEnemyId}`,
      "      path: path.none",
      "      pattern: pattern.none",
      "      position: { x: 192, y: -16 }",
      "",
    ].join("\n"),
    [path.join(contentRoot, "enemies", "scout.yaml")]: [
      "id: enemy.scout",
      "version: 1",
      "asset: enemy.scout",
      "collision: { radius: 12 }",
      "hp: 10",
      "score: 100",
      "",
    ].join("\n"),
    [path.join(contentRoot, "bullets", "red_small.yaml")]: [
      "id: bullet.red_small",
      "version: 1",
      "asset: bullet.red_small",
      "collision: { radius: 4 }",
      "",
    ].join("\n"),
    [path.join(contentRoot, "player-shots", "basic.yaml")]: [
      "id: playerShot.basic",
      "version: 1",
      "asset: shot.player_basic",
      "collision: { radius: 5 }",
      "damage: 5",
      "fire: { intervalTicks: 3 }",
      "projectile:",
      "  velocity: { x: 0, y: -8 }",
      "  lifetimeTicks: 3",
      "",
    ].join("\n"),
    [path.join(contentRoot, "patterns", "none.yaml")]: "id: pattern.none\nversion: 1\n",
    [path.join(contentRoot, "paths", "none.yaml")]: "id: path.none\nversion: 1\n",
  };
  await Promise.all(Object.entries(files).map(([filePath, text]) => writeFile(filePath, text, "utf8")));
  return Object.freeze({ gameDefinitionPath, contentRoot });
}

function createIoCapture(): Readonly<{
  io: ValidateContentCliIo;
  stdout: () => string;
  stderr: () => string;
}> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return Object.freeze({
    io: Object.freeze({
      writeStdout(text: string) { stdout.push(text); },
      writeStderr(text: string) { stderr.push(text); },
    }),
    stdout: () => stdout.join(""),
    stderr: () => stderr.join(""),
  });
}
