# 同じランタイムで別タイトルを作る

LUMEN TIDE は、DANMAKU KIT と同じ画面、入力、ステージ進行、リプレイを使う。ゲームの定義と素材は
[`apps/lumen-tide/`](../apps/lumen-tide/) にあり、既存の `apps/sample-title/content/` やその画像は読み込まない。
別の描画エンジンを使う場合は [Core API](core-api.md) から始められる。

## まず LUMEN TIDE を遊ぶ

リポジトリのルートで `npm ci` を済ませ、次のコマンドを実行する。

```sh
npm run validate-content:lumen-tide
npm run build:lumen-tide
```

`apps/lumen-tide/dist/index.html` を開き、Enter で開始する。Z の長押しで連射し、矢印キーで動き、Shift で速度を落とす。
残機は 4。ボムと属性切替は使えない。結果画面の V で同じプレイを再生できる。
開発中は `npm run dev:lumen-tide` で起動し、URL に `?preview=stage:stage.moonpool&paused=1` を付けると開始時点から N で 1 tick ずつ動かせる。

複数面の進行や独自の描画・音声を実装する例は [ORBITFALL](../apps/orbitfall/README.md) にある。
こちらは Vite の content 検証、ファイル起動、キー入力の処理を共用し、専用のエントリーから Core を直接呼ぶ。

| 最初の出現 tick | [Moonpool](../apps/lumen-tide/content/stages/moonpool.yaml) の攻撃 |
| --- | --- |
| 36 | 小魚が左右から交差し、自機を挟む 2 方向に速度差のある弾を撃つ |
| 300 | 3 体のクラゲが漂い、輪と扇の形に弾を広げる |
| 594 | 小魚が縦に潜り、自機に向けて 3 連弾を撃つ |
| 840 | エイが角度をずらした 2 つの輪と扇状の連弾を繰り返す。エイを倒すとクリアできる |

## データを差し替える

たとえば `apps/my-title/` を用意し、LUMEN TIDE の `config/`、`content/`、`public/` と `vite.config.ts` をコピーする。
生成物の `dist/` はコピーせず、新しいディレクトリでビルドする。以下のコマンドはリポジトリのルートから実行する。

1. `apps/my-title/vite.config.ts` でタイトルを指定する。第 1 引数はこの設定ファイルのディレクトリ、第 2 引数はブラウザとタイトル画面の名前。共通のエントリーは `apps/sample-title/src/main.ts` にある。
2. `config/game-definition.yaml` の `contentVersion` を `my-title@content.1` など他のタイトルと重複しない値にする。定義の異なる版を配布するときも更新する。保存データとリプレイの互換性判定に使う。
3. 自機の `defaultPlayerId` と `content/players/` の ID を合わせ、ステージの敵、経路、弾幕を変更する。まずステージを 1 つ作ると確認しやすい。通常起動では読み込んだ最初のステージと、そこで選べる最初の難易度を使う。
4. 画像を `public/assets/` に置き、`content/assets/manifest.yaml` のキーとパスを合わせる。パスは `assets/sprites/skiff.svg` のように `public/` からの相対パスにする。設定の検証と、画像を正しく表示できるかの確認は両方行う。

```ts
import { titleConfig } from "../sample-title/vite/title-config.ts";

export default titleConfig(new URL("./", import.meta.url), "My Title");
```

```sh
npm run validate-content -- --game-definition apps/my-title/config/game-definition.yaml --content-root apps/my-title/content
npm exec -- vite build --config apps/my-title/vite.config.ts
npm exec -- vite --config apps/my-title/vite.config.ts
```

ビルド結果は `apps/my-title/dist/` に出る。このディレクトリは再ビルドで初期化されるので編集する画像は `public/` に置く。
ルートの `npm run build` に含める場合は `package.json` にビルドコマンドを追加し、設定の型検査には
`apps/sample-title/tsconfig.node.json` の `include` に設定ファイルを足す。

## 連番画像と効果音

fxgraph の等間隔 PNG シート、segraph の WAV は `public/assets/` に置く。
[ORBITFALL の manifest](../apps/orbitfall/content/assets/manifest.yaml) と [コマの指定方法](content-authoring/examples/README.md#連番のエフェクト) を参照。
Phaser の共通ランタイムは次のキーを使う。使わない演出と音は登録しなくてよい。

| 場面 | エフェクト | 効果音 |
| --- | --- | --- |
| 出撃・発射 | 自機に追従する `fx.jet` | `se.launch`、`se.shot` |
| 自弾命中・敵撃破 | `fx.hit`、`fx.burst` | `se.hit`、`se.burst` |
| 自機被弾・ボム | `fx.burst`、ボム定義の `asset` | `se.damage`、`se.bomb` |
| ボス警告・撃破 | 撃破時に `fx.boss` | `se.warning`、`se.boss` |
| 面クリア | — | `se.clear` |

音声は `type: audio` と `usage: audio` を指定し、操作後に再生する。M キーで消音できる。
メニューの `se.select` は ORBITFALL で使う。効果音の音量と連射間隔は [SoundBank](../apps/sample-title/src/ui/sound-bank.ts) にある。
読み込めない素材は `required: true` なら起動を止め、任意なら同じ種類の `fallback` をたどる。
代替先のない任意の音声と装飾用エフェクトは省略する。ステージ開始に必要な機体画像などは解決できなければ開始できない。

## 追加機能と制約

- `enabledFeatures: []` なら基本の移動、ショット、被弾、スコア、ステージ終了で遊べる。追加機能の入力と HUD は無効になる。ボム、属性、ランク、グレイズ、アイテムの例は [DANMAKU KIT の設定](../apps/sample-title/config/game-definition.yaml) と [作例](content-authoring/examples/README.md) にある。
- 共通ランタイムは縦 448、横 384、60 tick/秒で動く。画面サイズ、キー割り当て、HUD の配置は YAML の設定項目に含まれない。
- ボスを指定する方法は [ボス戦](core-api.md#ボス戦) にある。共通ランタイムは先頭の 1 面を起動する。面選択・ボス HP 表示・通しプレイを実装するときは [Flight](../apps/orbitfall/src/runtime/flight.ts) と [再生記録](replay.md) を参照。
- ここでの選択はビルド時に行う。プレイ中のタイトル切替は提供していない。ファイル起動時は最後にビルドした内容を使う。
- ブラウザへは検証済みの定義、素材の一覧とファイル起動用画像を渡す。検証ツールと YAML の読み取りは Node.js 側で行う。診断の見方は [CLI ガイド](validate-content.md) にある。
