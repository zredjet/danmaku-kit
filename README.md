# danmaku-kit

汎用的に再利用できる 2D シューティングゲーム（弾幕）基盤の開発プロジェクトです。package は `@danmaku-kit/core`（Core、
`packages/core`）、`@danmaku-kit/validate-content`、`@danmaku-kit/sample-title` で、Core の入口は `createDanmakuCore()` です。

最初の設計書は [docs/design.md](docs/design.md) にあります。実装順序は
[docs/implementation-plan.md](docs/implementation-plan.md) で管理します。

[Phase 5](docs/implementation-plan.md#phase-5-タスク分割実ゲームからの機能拡張) で、[ORBITFALL](apps/orbitfall/README.md) の開発で必要になった敵 HP と着弾位置の通知、アセット読み込み、PNG 連番・WAV、複数面の進行、ボス戦を実装した。
共通ランタイムからタイトルを作る最小例は **LUMEN TIDE**。3 面を通して試す場合は `npm run dev:orbitfall` で起動する。
独自タイトルの作り方は [タイトルの追加](docs/new-title.md)、外部プロジェクトでの利用は
[Core API](docs/core-api.md) と [validate-content](docs/validate-content.md) を参照。

[Phase 3（プレイフィール）](docs/implementation-plan.md#phase-3-タスク分割プレイフィール) の 3-8 まで実装した。
サンプルでは、敵弾をかすめると `GRAZE` が増える。自機と同じ色の弾は接触すると吸収し、逆の色の敵にはショットが 2 倍効く。
ボムは敵弾を消し、敵全体にダメージを与える。得点、被弾、ボム使用によって `RANK` が変化し、その後に登場する敵の弾速と発射間隔に反映される。
[リプレイ](docs/replay.md) は直近に終了した 1 プレイをページ内に記録する。再読み込みすると消える。

Phase 2B（Authoring / content expansion）まで完了した。ブラウザで sample stage 1 を clear まで遊べ、content を YAML で書いて
validate-content の診断と docs（[examples](docs/content-authoring/examples/README.md)、[error guide](docs/content-authoring/error-guide.md)、
[sample content spec](docs/sample-content-spec.md)）で直し、dev server の Preview で単体再生して確かめられる。完了の判定は
[docs/implementation-plan.md](docs/implementation-plan.md) の「Phase 2A 完了判定」と「Phase 2B 完了判定」にある。

現在の方針:

- Core は renderer 非依存の TypeScript package として作る。
- Sample app は Phaser + TypeScript + Vite で作る（`apps/sample-title`）。
- ゲームルールの正本は Phaser ではなく `packages/core` に置く。
- ステージ、敵、弾幕、弾、アセットは外部データとして定義する。
- 斑鳩や東方のような精密操作と弾幕の読みやすさを重視する。

## サンプルを直接遊ぶ

初回は Node.js 24 以上と npm 11 系を用意し、リポジトリのルートで次を実行する。

```sh
npm install
npm run build
```

ビルド後、遊びたいタイトルの HTML をブラウザで開き、Enter を押す。

| タイトル | 直接開くファイル | 内容 |
| --- | --- | --- |
| DANMAKU KIT | [`apps/sample-title/index.html`](apps/sample-title/index.html) または `apps/sample-title/dist/index.html` | ボム、属性切替、グレイズ、ランク、アイテムのある 6 波 |
| LUMEN TIDE | `apps/lumen-tide/dist/index.html` | 海の生き物をモチーフにした 4 波。矢印キー、Shift、Z だけで攻略する |
| [ORBITFALL](apps/orbitfall/README.md) | [`apps/orbitfall/index.html`](apps/orbitfall/index.html) または `apps/orbitfall/dist/index.html` | 衛星軌道・地球降下・地下炉心施設を攻略する高難度の全 3 面。各面の練習、専用ボス、fxgraph の演出、segraph の効果音 |

サーバーは不要。別の場所へ移すときは各タイトルの `dist` フォルダーごとコピーする。
直接開いたときは最後にビルドした内容で動くので、ソースや画像を変更したら `npm run build` を再実行する。

## 開発コマンド

前提:

- Node.js 24 以上
- npm 11 系
- Node の `--experimental-strip-types` で TypeScript source を直接実行する
- workspace の Core は TypeScript ソースを参照する。ローカル配布用の JavaScript と型定義は `npm run pack:local` で作る
- workspace package の import 検証を含むため、初回は `npm install` で workspace symlink を作成する
- CI / clean checkout では `npm ci` を使う

```sh
npm install
npm run check
```

`npm run check` は型検査、テスト、3 タイトルの content 検証と本番ビルド、別プロジェクトにインストールした Core と CLI の検証を行う。
ORBITFALL の開発サーバーは `npm run dev:orbitfall` で起動する。[操作・素材編集・設計の手引き](apps/orbitfall/README.md) を参照。

### DANMAKU KIT と LUMEN TIDE の共通ランタイム

開発サーバーは DANMAKU KIT なら次のコマンド、LUMEN TIDE なら `npm run dev:lumen-tide` で起動する。
各タイトルの `config/game-definition.yaml` と `content/` の変更はその場で検証される。ゲームの内容を変更するとステージが再開し、
画像のパスを変更するとテクスチャを読み直す。設定に誤りがあると画面下端に診断が表示され、修正するまで以前の内容で動作する。

```sh
npm run dev
```

sample app の操作:

| 操作 | key |
| --- | --- |
| 移動 | 矢印 key |
| 低速移動（当たり判定を表示） | Shift |
| shot | Z |
| ボム（DANMAKU KIT のみ、3 個） | X |
| 青と赤の属性を切り替える（DANMAKU KIT のみ） | C |
| 最新のリプレイを再生（タイトル・結果画面） | V |
| 開始 / 再生中や結果画面からタイトルへ戻る | Enter、Space |
| 一時停止 / 再開（リプレイも共通） | P、Esc |
| debug overlay（collider と debug HUD） | Backquote、F3（dev server では最初から表示） |

URL に `?seed=<文字列>` を付けると、毎回その seed で stage を始める（debug HUD に seed が出る）。`?difficulty=<difficulty>` は stage が持つ difficulty を選ぶ（持たなければ最初の difficulty）。

dev server（と test build）では `?preview` を付けると Preview を開き、stage、enemy（path と pattern を選ぶ）、pattern、path を単体再生する。`?preview=pattern:pattern.gunship_barrage` のように対象を URL で選べる（`stage:<id>`、`enemy:<enemy>,<path>,<pattern>`、`pattern:<id>`、`path:<id>`）。右上の panel で対象、seed、difficulty を選び、R で始め直し、P で pause、pause 中に N で 1 tick 進める。dev-only の cheat として、被弾しても stage が終わらない invincible と、stage の途中の spawn から始める jump も選べる（URL の `invincible=1`、`jump=<tick>`）。paused（URL の `paused=1`）を選ぶと、開始演出の後に tick 0 で止まり、N で 1 tick ずつ進められる。

browser smoke / regression test は Playwright で、`npm test` / `npm run check` とは別に実行する。`vite build --mode test` の bundle を `vite preview`（port 4173）で配って Chromium で試す。Chromium がない環境では先に `npx playwright install chromium` を実行する。screenshot の baseline は platform ごとに `apps/sample-title/e2e/__screenshots__/` に置く。GitHub Actions の CI（`.github/workflows/ci.yml`）は check と browser test を実行し、screenshot を Linux の baseline と比べる。screenshot を足したら、手動の Browser baselines workflow で Linux の baseline を作り、artifact の `*-linux.png` を確かめて commit する（baseline がないと CI は失敗する）。

```sh
npm run test:browser
```

その他の開発コマンド:

| コマンド | 内容 |
| --- | --- |
| `npm run validate-content:sample` | sample app の content を validate-content の CLI で検証し、JSON で出力する |
| `npm run validate-content:lumen-tide` | LUMEN TIDE の設定と content を検証する |
| `npm run build:lumen-tide` | LUMEN TIDE だけをビルドする |
| `npm run validate-content:orbitfall` | ORBITFALL の設定と content を検証する |
| `npm run build:orbitfall` | ORBITFALL だけをビルドする |
| `npm run pack:local` | Core と CLI の npm パッケージを `dist/packages/` に生成する |
| `npm run test:packages` | パッケージを再生成し、一時プロジェクトで型検査、起動、復元、CLI 実行を確認する |
| `npm run validate-content -- --game-definition <file> --content-root <dir> --format human` | 任意の content を検証する。content の最小の例は `docs/content-authoring/examples/`、診断の code ごとの説明は `docs/content-authoring/error-guide.md` にある |
| `UPDATE_SAMPLE_TITLE_GOLDENS=1 npm test` | sample stage 1 の headless replay golden を作り直す（差分を確かめてから commit する） |
| `npm run update-validate-content-goldens` | validate-content の CLI golden を作り直す |
| `npm run test:browser -- --update-snapshots` | browser test（smoke と Preview の regression）の screenshot baseline を作り直す（baseline は platform ごと） |
| `npm run generate-sine-table` | Core の決定的な sine 表を生成し直す |
