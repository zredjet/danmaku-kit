# 別タイトルで Core を使う

`@danmaku-kit/core` は入力を 1 tick ずつ受け取り、その時点のゲーム状態とイベントを返す。描画、入力機器、時計、ポーズ、音、ファイルの読み書きはホストが担当する。Core は画像のキーを検証し、ホストはそのキーに対応する素材を用意する。

## 導入

Node.js 24 以上と ESM を使う。このリポジトリ内では、ルートで `npm install` を実行するとワークスペースから `@danmaku-kit/core` を import できる。

別プロジェクトで使う場合は、リポジトリのルートで `npm run pack:local` を実行する。`dist/packages/` に生成された `danmaku-kit-core-<version>.tgz` を利用先のルートにコピーし、そこでインストールする。バージョンが `0.0.0` の場合は次のように実行する。

```sh
npm install ./danmaku-kit-core-0.0.0.tgz
```

このパッケージには JavaScript と型定義が入っている。サンプルの画像やステージ、検証ツールは別途用意する。このガイドで紹介する `docs/` と `tests/` のパスはソースリポジトリを基準にしている。

## 2 tick でクリアする例

次の例を利用先のルートに `harbor.mts` として保存する。`node --experimental-strip-types harbor.mts` を実行すると、`0 playing`、`1 stageCleared 25` の順に表示される。

```ts
import { createDanmakuCore } from "@danmaku-kit/core";
import type { CoreResult, GameDefinition, InputFrame } from "@danmaku-kit/core";

function read<T>(result: CoreResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  for (const warning of result.warnings) console.warn(warning);
  return result.value;
}

const definition: GameDefinition = {
  schemaVersion: "1",
  enabledFeatures: [],
  defaultPlayerId: "player.kite",
  content: {
    version: "kite@1",
    assetKeys: { keys: ["kite", "bell", "spark"] },
    players: [{
      id: "player.kite", version: 1, asset: "kite",
      movement: { speed: 6, focusSpeed: 2 }, collision: { radius: 2 },
      life: { initialLives: 2, invincibleTicksAfterHit: 30 },
      shot: { definition: "playerShot.spark" },
    }],
    playerShots: [{
      id: "playerShot.spark", version: 1, asset: "spark",
      collision: { radius: 5 }, damage: 1, fire: { intervalTicks: 4 },
      projectile: { velocity: { x: 0, y: -8 }, lifetimeTicks: 8 },
    }],
    stages: [{
      id: "stage.harbor", version: 1, difficulties: ["hard"],
      timeline: [{
        tick: 0,
        action: {
          type: "spawnEnemy", enemy: "enemy.bell", path: "path.still",
          pattern: "pattern.silent", position: { x: 192, y: 370 },
        },
      }],
    }],
    enemies: [{
      id: "enemy.bell", version: 1, asset: "bell",
      collision: { radius: 10 }, hp: 1, score: 25,
    }],
    bullets: [],
    paths: [{ id: "path.still", version: 1 }],
    patterns: [{ id: "pattern.silent", version: 1 }],
  },
};

const core = createDanmakuCore();
const game = read(core.load(definition));
const session = read(game.startStage({
  stageId: "stage.harbor", difficulty: "hard", seed: "east-wind",
}));
const input: InputFrame = {
  tick: 0, axes: { moveX: 0, moveY: 0 },
  pressed: ["shot"], held: [], released: [],
};
const first = read(session.tick(input));
console.log(first.tick, first.state.status);

const saved = read(session.serialize());
const resumed = read(game.restore(saved));
const last = read(resumed.tick({ ...input, tick: saved.expectedTick, pressed: [] }));
console.log(last.tick, last.state.status, last.state.score);
```

自機は y=400 から発射し、弾は tick 0 で y=392、tick 1 で y=384 に達する。敵の中心は y=370 で、弾と敵の判定半径の合計は 15。復元後の最初の tick で距離が 14 になり、敵を倒して 25 点を得る。`tests/core-host.test.ts` では、同じ例でパックの切り替えとリプレイまで確認している。

## ホストへの組み込み

### 1. 定義を読み込む

`createDanmakuCore()` の戻り値は複数のタイトルで共有できる。タイトルごとに `core.load(definition)` を呼び、成功値の `LoadedGame` を保持する。Core は読み込み時に定義を複製して検証し、以後その内容を固定する。元の定義を後から変更しても、先に読み込んだゲームには影響しない。差し替える場合は改めて `load()` を呼ぶ。

- `GameDefinition` は JSON として保存できるプレーンなデータで作る。`schemaVersion` は `"1"`。未使用の基本コレクションにも空配列を渡す。オプション項目は省略できる。
- `content.version` は別タイトルや別の内容と重複しない識別子にする。Core が全定義のチェックサムを生成して比較する仕組みはない。ステージやルールの変更時には必ず更新する。
- 分割 YAML を使う場合は、ビルド時に `@danmaku-kit/validate-content` の `loadValidatedGameDefinition()` で `GameDefinition` にまとめる。`docs/content-authoring/examples/README.md` にファイル構成と検証方法がある。ブラウザで動かすコードは組み立て済みの定義を受け取ればよい。

### 2. ステージと描画の準備

`game.startStage({ stageId, difficulty, playerId, seed })` は独立した `StageSession` を作る。`playerId` を省略すると `defaultPlayerId` を使う。難易度はそのステージが受け付ける `normal` または `hard`。`seed` は空白以外の文字を含む長さ 128 以下の文字列にする。

ホストは `core.simulation` から以下の値を起動前に読める。いずれも読み取り専用で、タイトルごとの変更は未対応。

| プロパティ | 現在値 | 用途 |
| --- | --- | --- |
| `ticksPerSecond` | 60 | 1 tick の時間は `1000 / ticksPerSecond` ミリ秒 |
| `playfield.width`、`playfield.height` | 384、448 | 左上が原点で、右と下が正方向。自機の中心は両端を含む範囲内を移動する |
| `playerStartPosition.x`、`playerStartPosition.y` | 192、400 | 最初の tick を進める前の自機の位置 |

画面サイズを変えるときはホストで表示倍率と余白を調整する。テストで `load` だけを差し替える場合は `Pick<DanmakuCore, "load">` を使える。`DanmakuCore` 全体を模倣する場合は `simulation` も必要になる。

### 3. 入力を渡し、結果を描画する

ホストの時計で経過時間を積算し、1 tick 分の時間ごとに `session.tick(input)` を呼ぶ。描画フレームと tick の回数は異なってよい。ポーズ中は tick を止め、再開時は停止中の時間を積算から除く。

- `input.tick` は 0 から始め、成功したら 1 増やす。無入力でも 1 tick につき 1 件渡す。`axes.moveX` と `axes.moveY` はそれぞれ `-1`、`0`、`1` のいずれか。
- `held` は押下中、`pressed` は押した瞬間、`released` は離した瞬間のアクション配列。1 回の描画で複数 tick 進める場合、押した瞬間と離した瞬間はそれぞれ 1 回だけ渡す。基本操作は `shot` と `focus`。
- `GameFrame.state.entities` の各要素を `id` で追跡し、`definitionId` からタイトルの素材を引く。`state.player` と `state.score` は HUD に使える。`state.features?.pickups` は基本の entity 配列とは別に描画する。
- `kind === "enemy"` なら `hp` は命中・ボムを反映した現在値。旧フレームも扱うため型は省略可能だが、Phase 5 の出力では生存中の敵に必ず含める。初期値は敵定義の `hp` を参照する。
- `GameFrame.events` はその tick 限りの通知。複数 tick をまとめて進めてもイベントは各 tick 分処理し、画面は最後の状態から描ける。
- 敵・自弾の `entityDestroyed` は消滅時点の中心座標 `position` と `definitionId` を含む。生成と消滅が同じ tick でも利用できる。旧形式に限り座標がない場合は直近の位置を参照する。
- `state.status` の型は `StageStatus`。`playing` の間だけ次の tick に進む。`stageCleared` と `gameOver` は終了フレームで、その後の `tick()` は `stageSession.ended` を返す。

### 4. 保存、復元、リプレイ

`session.serialize()` は tick を進めずに `SerializedGameState` を返す。ホストは JSON 化して保存し、同じ定義を読み込んだ `game.restore(snapshot)` で新しいセッションを得る。次の入力には `snapshot.expectedTick` を使う。終了済みなら復元後も終了状態が続く。

復元時には Core・スキーマ・入力形式・状態ハッシュ形式・コンテンツの各バージョンと有効な機能が一致する必要がある。`createDanmakuCore({ coreVersion: "0.0.0" })` で Core のバージョンを指定できる。省略時は `"0.0.0"`。配布時は実際の実装に対応する SemVer を使う。

リプレイを作るホストは、開始時の `seed` と成功した各 tick の入力も別途記録する。再生には `game.createReplayPlayback(recording)` を使い、再生中に保存した位置へは `game.restoreReplayPlayback(recording, checkpoint)` で戻る。再生中の `tick()` は引数を取らない。互換性の判定と保存形式は `docs/replay.md` を参照。

## オプション機能

使う機能をホストで登録し、タイトルの `enabledFeatures` で選択する。たとえば上の例でグレイズを有効にするには、次のように Core を作り、`load()` に渡す定義にも設定を足す。

```ts
import { grazeFeature } from "@danmaku-kit/core/features/graze";

const withGraze = createDanmakuCore({ features: [grazeFeature] });
const grazeGame = read(withGraze.load({
  ...definition,
  enabledFeatures: ["graze"],
  content: {
    ...definition.content,
    players: definition.content.players.map(player => ({
      ...player, graze: { radius: 12, oncePerBullet: true },
    })),
  },
}));
```

各モジュールは `@danmaku-kit/core/features/<機能名>` から import する。

| `enabledFeatures` に指定する機能名 | 登録する値 | 主な設定 |
| --- | --- | --- |
| `bomb` | `bombFeature` | `features.bombs`、自機の `bomb`、入力 `bomb` |
| `graze` | `grazeFeature` | 自機の `graze` |
| `affinity` | `affinityFeature` | `features.affinities`、`defaultAffinityRulesId`、自機の初期属性と切替順、入力 `switchAffinity` |
| `rank` | `rankFeature` | `features.rankRules`、`defaultRankRuleId` |
| `pickup` | `pickupFeature` | `features.pickups`、敵の `drops` |
| `boss` | `bossFeature` | ステージの `boss.enemy`、`warningTicks`、任意の `phases` |

表の `features.*` は `content.features` 配下のコレクションを指す。`advancedScoring` は予約名で、現在は使えない。機能は同じ Core パッケージから読み込む。内部ファイルの直接 import と独自モジュールの登録は公開 API の対象外。

### ボス戦

`@danmaku-kit/core/features/boss` から `bossFeature` を読み込み、`features` に登録して `enabledFeatures` に `"boss"` を加える。
[ORBITFALL の 1 面](../apps/orbitfall/content/stages/01_orbit.yaml) では最後の敵をボスに指定している。
次は HP が 600 より大きい敵に 2 つの形態を設定する例。既存のステージ定義の最上位に追記する。

```yaml
boss:
  enemy: enemy.warden
  warningTicks: 120
  phases:
    - { id: shield, hpTo: 600, pattern: pattern.warden }
    - { id: core, hpTo: 0, pattern: pattern.seraph }
```

- 対象の敵は timeline に一度だけ出す。`warningTicks` は出現 tick 以下で、0 の場合は警告を出さない。
- `phases` を省略すれば、登場時の弾幕をそのまま使う。指定時は全形態で `steps` を使い、最初の弾幕を出現時のものに合わせる。上の例では残り HP が 600 以下になった次の tick から `pattern.seraph` が動く。発射済みの弾は残る。
- `frame.state.features?.boss` で `enemyId`、`spawnTick`、`entityId`、`phaseId`、`status` を読める。登場前の個体 ID と形態 ID、形態なしの形態 ID は `null`。HP は個体 ID が一致する敵から読む。
- `bossWarning`、`bossAppeared`、`bossPhaseChanged`、`bossDefeated`、`bossEscaped` を通知する。撃破後は通常の終了条件を待ち、未撃破の退場や残機 0 はゲームオーバーになる。

## エラーを扱う

`load()` 以降のメソッドは `CoreResult<T>` を返す。成功時の `warnings` は空とは限らない。失敗時は `errors` の `code` で分岐し、`message` と、取得できれば `schemaPath`、`referrerId`、`targetId` を表示する。上の例の `read()` は説明用にエラー時に例外を投げている。

| 場面 | ホストの対応 |
| --- | --- |
| `createDanmakuCore()` に重複した機能や不正なモジュールを渡した | ホストの組み立てを修正する。この場合は `TypeError` が発生する |
| `feature.unsupported` | 選択した機能の登録を確認する |
| `input.invalidShape`、`input.tickMismatch` | 入力を修正して同じ tick を再試行する |
| `state.*` | 対応するバージョンのコンテンツと保存データを選び直す |
| `stageSession.fatal` | そのセッションの実行と保存を中止する。新しいセッションを開始するか、最後の正常な保存から復元する |

各診断の原因と直し方は `docs/content-authoring/error-guide.md` を参照。
