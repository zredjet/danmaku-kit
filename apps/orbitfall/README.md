# ORBITFALL　オービットフォール

衛星軌道から地球へ降下し、地下炉心施設の最深部を目指す全 3 面の縦スクロール弾幕シューティング。
Danmaku Kit の公開 API による、複数面をつないだゲームの実装例。

## 遊ぶ

ビルド済みなら [index.html](index.html) をブラウザで開く。初回のビルドはリポジトリのルートで Node.js 24 以上と npm 11 系を使う。

```sh
npm ci
npm run build:orbitfall
```

配布するときは `apps/orbitfall/dist/` の `index.html` と `game.js` を一緒にコピーする。画像と音声は本番ビルドの JavaScript に含まれる。直接開く場合は編集後にビルドし直す。開発中は `npm run dev:orbitfall` で起動し、表示された URL を開く。設定と YAML の保存時には検証後にページが再読み込みされる。

- **CAMPAIGN** は 1 面から開始し、各ボス撃破後に NEXT STAGE で進む。次の面へ持ち越すのは得点。各面で残機 3、ボム 2 に戻る。途中で RETRY を選ぶと、その面の開始時点の得点からやり直せる。最高得点は通しプレイの結果画面でブラウザに保存する。
- **PRACTICE** は好きな面を選んで練習できる。1 面ごとに終了し、最高得点の記録からは除外する。
- **REPLAY** は結果画面から直前の面を再生する。プレイの入力はページ内のメモリだけに残り、次の出撃やタイトルへの復帰で破棄される。

| 操作 | キー |
| --- | --- |
| 選択・決定 | ↑ ↓ ・ Enter / Space / Z |
| 移動 | 矢印キー |
| ショット | Z 長押し |
| 低速移動・自機の当たり判定を表示 | Shift |
| ボム | X |
| 一時停止・再開 | Esc / P |
| 結果画面からリプレイ | V |
| 効果音の切り替え | M |

プレイ画面をドラッグすると相対移動しながら連射する。タッチ画面では低速とボムのボタンも使える。
ブラウザが音声を許可する最初の操作から効果音が鳴る。音声を利用できない環境でもゲームは進む。

自機の当たり判定は中心の半径 2.2。敵弾を半径 11 の範囲でかすめると、1 発につき 1 回 GRAZE が増える。グレイズの数と得点は別に記録する。
ボムは画面の敵弾をすべて消し、1 発ごとに 5 点加算。敵全体に 65 ダメージを与え、100 tick 無敵になる。1 秒は 60 tick。

## 各面の攻略と調整

| 面・出現表 | 専用ボス・弾幕 | 登場 | HP | 注目する攻撃 |
| --- | --- | ---: | ---: | --- |
| [01 衛星軌道](content/stages/01_orbit.yaml) | [WARDEN](content/patterns/warden.yaml) | 24 秒 | 860 | 少しずつ回転する三重の環。橙の自機狙いを横へ誘導する |
| [02 地球降下](content/stages/02_reentry.yaml) | [SERAPH](content/patterns/seraph.yaml) | 26 秒 | 990 | 二色の扇と急降下。左右の隙間を使い、ボスの進路を空ける |
| [03 地下炉心施設](content/stages/03_core.yaml) | [CITADEL](content/patterns/citadel.yaml) | 28 秒 | 1120 | 段違いの弾列と四重の環。速い小弾を抜けた後の大弾に注意 |

- 出現順と時刻は上表の左列、発射間隔・角度・速度はボス名のリンクから編集できる。各面で最後に登場する敵がボス。攻撃は時間で切り替え、最後の `loop` で繰り返す。
- [enemies](content/enemies/) に HP、加点と当たり判定、[paths](content/paths/) に進入・旋回経路がある。終点を画面内に置くことで、撃破されるまでボスが残る。
- [自機](content/players/nova.yaml) で残機、移動と低速移動の速度、[ショット](content/player-shots/pulse.yaml) で連射間隔と威力、[ボム](content/bombs/flux.yaml) で初期数と効果を調整する。
- [manifest](content/assets/manifest.yaml) のキーから [public/assets](public/assets/) の実ファイルを引く。[fxgraph の 5 グラフと PNG 再生成手順](graphs/effects/README.md)、[segraph の 10 グラフと WAV 再生成手順](graphs/audio/README.md)、[タイトル原画・各面背景の生成プロンプト](graphs/art.md) も収録した。通常のビルドやプレイに両ツールのインストールは不要。

## Danmaku Kit で実装した範囲

| 責務 | 担当 |
| --- | --- |
| 敵の移動・発射、当たり判定、得点、ボム、グレイズ、クリア判定、入力の再生 | `@danmaku-kit/core` と `bomb`、`graze` の各 feature。難度は 1 種類で、定義上の ID は `normal`。難しさは配置と弾幕で作っている |
| YAML と manifest の検証、Vite の virtual module、ファイルからの起動、キー入力のラッチ | 既存サンプルと共通。本番ビルドで埋め込める素材に effect の PNG、audio の WAV を追加 |
| ボス警告・HP、面の順序、得点の持ち越し、練習、リトライ | [Flight](src/runtime/flight.ts) と [ゲーム進行](src/main.ts)。1 面につき 1 つの Core session を使う。ボスの HP は登場時とダメージがあり得る tick に公開の `serialize()` から取得 |
| 背景・機体・弾・噴射・爆発、音声 | [Canvas 2D 描画](src/view/field.ts)、[イベントと演出の対応](src/runtime/effects.ts)、[Web Audio](src/audio.ts)。グラフを事前に等間隔の PNG シートと WAV に書き出して使う |

Core にボスやキャンペーンの専用スキーマはない。今回は Core の変更なしで構成した。既存の Phaser サンプルでは静止画の読み込みと表示が利用できる。manifest で effect や audio を宣言しただけでは再生されない。ORBITFALL の専用画面でコマの切り出しと発音を行い、[sheets.ts](src/runtime/sheets.ts) に各シートの寸法・再生間隔を置いた。fxgraph と segraph のグラフをブラウザで直接解釈する機能は含まない。

## 動作確認

```sh
npm run validate-content:orbitfall
node --experimental-strip-types --test "tests/orbitfall*.test.ts"
npm run test:browser -- orbitfall.spec.ts
```

[自動操作](../../tests/fixtures/orbitfall-inputs.ts) は公開フレームの敵と弾を見て 10 tick ごとに移動を選ぶ。
[ステージ検証](../../tests/orbitfall.test.ts) では通常射撃と移動だけで各面をクリアし、ボス戦中の保存・復元と完全リプレイを照合する。[進行の検証](../../tests/orbitfall-flight.test.ts) ではボムを使う経路、撃破、再挑戦時の得点、練習の終了も扱う。
[ブラウザ試験](../sample-title/e2e/orbitfall.spec.ts) は実際の画面で通しプレイ、各面の選択、音声再生、消音、オフライン起動、ドラッグとタッチ操作を検査する。自動操作のクリアは、人が感じる難易度の評価とは区別する。
