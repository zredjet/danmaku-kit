# validate-content の使い方

`validate-content` はゲーム設定と分割された YAML を読み、定義の形式、ID の参照、有効な機能、弾幕パターンとその実行上限を検証する。Node.js 24 以上で動作する。検証するファイルは書き換えない。

## まずサンプルで試す

このリポジトリではルートで `npm ci` を済ませ、次のコマンドを実行する。

```sh
npm run --silent validate-content -- --help
npm run --silent validate-content -- --version
npm run --silent validate-content -- \
  --game-definition docs/content-authoring/examples/game-definition.yaml \
  --content-root docs/content-authoring/examples/content
```

リポジトリ内の最小の例を検証すると、次のように表示される。各タイトルは `npm run validate-content:sample` と `npm run validate-content:lumen-tide` で検証できる。

```text
Validation passed: docs/content-authoring/examples/content
Summary: 0 error(s), 0 warning(s), 0 info(s)
```

## 自分のタイトルを検証する

リポジトリのルートで `npm run pack:local` を実行し、`dist/packages/` の 2 つの `.tgz` を利用先プロジェクトのルートにコピーする。
CLI は同じバージョンの Core を使うので、両方を一緒にインストールする。依存する `yaml` は npm が解決する。
次はバージョン `0.0.0` の例。インストール後は利用先の設定ファイルを指定して実行する。

```sh
npm install ./danmaku-kit-core-0.0.0.tgz ./danmaku-kit-validate-content-0.0.0.tgz
npm exec -- validate-content --game-definition config/game-definition.yaml --content-root content
```

| オプション | 指定内容 |
| --- | --- |
| `--game-definition <file>` | 必須。ゲーム全体の設定を記述した YAML ファイル |
| `--content-root <directory>` | 必須。`assets/manifest.yaml` と定義の種類ごとのディレクトリを含むフォルダー |
| `--format human` | 既定。診断の場所、内容、件数をテキストで表示する |
| `--format json` | CI やエディターで読める JSON を出力する |
| `-h`、`--help` | 単独で指定する。使い方と終了コードを表示する |
| `--version` | 単独で指定する。検証ツールのパッケージバージョンを 1 行で表示する |

相対パスは実行時の作業ディレクトリを基準に解決する。各オプションは 1 回まで指定できる。オプション名と値は空白で区切る。

ゲーム設定は次のように書く。`contentVersion` はゲーム内の `content.version` になる。`content` は指定フォルダーから組み立てるため、設定ファイルには書かない。

```yaml
schemaVersion: "1"
enabledFeatures: []
defaultPlayerId: player.default
contentVersion: my-title@content.1
```

- 設定内の `defaultPlayerId` は `players/` で定義した自機の ID に合わせる。
- 定義は `players/`、`stages/`、`enemies/`、`bullets/`、`player-shots/`、`patterns/`、`paths/` の各直下に、1 ファイル 1 定義の UTF-8 の `.yaml` で置く。
- 機能に応じて `bombs/`、`affinities/`、`rank/`、`pickups/` に定義を追加する。グレイズは自機の `graze` 欄で設定する。
- 必須の `assets/manifest.yaml` にはアセットのキーと読み込み先などを登録する。CLI は定義と参照、[連番 PNG の設定](content-authoring/examples/README.md#連番のエフェクト) を検証する。PNG の寸法はビルド時にも照合する。素材の読み込み、WAV の復号、代替先の選択はゲームの起動時に行う。

## CI で結果を読む

`--format json` を指定すると診断を含む JSON が標準出力に 1 件出る。`npm run` を使う場合は `--silent` で npm の実行ログを抑える。リポジトリの最小構成を検証する例を示す。

```sh
npm run --silent validate-content -- \
  --game-definition fixtures/game-definition.minimum.yaml \
  --content-root fixtures/content-minimum \
  --format json
```

```json
{
  "schemaVersion": "1",
  "contentRoot": "fixtures/content-minimum",
  "ok": true,
  "diagnostics": [],
  "summary": {
    "errors": 0,
    "warnings": 0,
    "infos": 0
  }
}
```

| 終了コード | 意味 | 次に確認すること |
| --- | --- | --- |
| `0` | 検証成功、ヘルプ表示またはバージョン表示 | 検証では警告があっても成功する。`summary.warnings` も確認する |
| `1` | 内容の検証エラー | `diagnostics` の `code` と `message` を読み、該当する YAML を修正する |
| `2` | ツールが検証を完了できなかった | 引数、ファイルの存在、読み取り権限、出力先を確認する |

エラーの診断も標準出力に出る。標準出力に書けなかった場合は標準エラー出力に短い説明を出し、終了コード 2 を返す。

診断の `path`、`line`、`column` があれば、そのファイルの 1 始まりの行・列を開く。例えば `enemy.notFound` なら、参照元 `referrerId` が指定した `targetId` と、`enemies/` の定義の ID を照合する。機能に関する診断では `sourceId` と `schemaPath` が場所の手がかりになる。診断ごとの修正方法はリポジトリの `docs/content-authoring/error-guide.md` にまとめている。

## Node.js から同じ検証を使う

ビルド処理などで検証済みの定義も必要なときは、パッケージの公開関数を呼び出す。成功すると `definition` と `assetManifest` が得られる。`runResult` は成功時にも警告を含むことがある。

```js
import { formatValidateContentHuman, loadValidatedGameDefinition } from "@danmaku-kit/validate-content";

const result = await loadValidatedGameDefinition({
  gameDefinitionPath: "config/game-definition.yaml",
  contentRoot: "content",
});
process.stdout.write(formatValidateContentHuman(result.runResult.output));
process.exitCode = result.runResult.exitCode;
```
