# ORBITFALL のエフェクト

このディレクトリの `*.fx.json` が fxgraph で編集する原本。各グラフの `params.color` で発光色を、`params.size` で広がりを調整できる。`jet` の `size` は噴射の長さを変える。外部画像やフォントは使わない。

## シートと再生

PNG は `public/assets/effects/` に置く。左上から右へ、行を上から下へたどる。全シートとも余白・セル間隔なし、8 bit RGBA、通常のアルファ合成用。基準点は各コマの左上からのピクセル座標。

| manifest のキー | 用途 | 1 コマ | 列 × 行 | fps | 基準点 |
| --- | --- | --- | --- | --- | --- |
| `fx.hit` | 装甲への着弾 | 64 × 64 | 4 × 2 | 60 | (32, 32) |
| `fx.burst` | 小型機の火球と破片 | 96 × 96 | 4 × 3 | 30 | (48, 48) |
| `fx.boss` | 大型機の連鎖爆発と衝撃波 | 224 × 224 | 5 × 4 | 24 | (112, 112) |
| `fx.bomb` | 自機を中心とする青白い波紋 | 224 × 224 | 4 × 4 | 30 | (112, 112) |
| `fx.jet` | 機体後部から下向きに噴射 | 32 × 48 | 4 × 2 | 30 | (16, 8) |

`jet` は繰り返して再生する。他の 4 種は最終コマが透明になったら終了する。ゲームの切り出し・再生設定は [manifest.yaml](../../content/assets/manifest.yaml) の各 `sheet` にある。表示側の 60 Hz の時計から `floor(経過 tick × fps / 60)` でコマを求める。24 fps の `boss` は 20 コマを 50 tick で再生する。

## 再生成

ビルド済みの fxgraph と、同ツールの Playwright が使う Chromium を用意する。ゲームのリポジトリ直下から実行し、`FXGRAPH_ROOT` には fxgraph のリポジトリを指定する。

```sh
set -eu
cli="${FXGRAPH_ROOT:?Set FXGRAPH_ROOT}/packages/cli/dist/fxgraph.js"
graphs=apps/orbitfall/graphs/effects
dest=apps/orbitfall/public/assets/effects
tmp=$(mktemp -d)
node "$cli" doctor
node "$cli" lint "$graphs" --strict
for graph in "$graphs"/*.fx.json
do
  name=$(basename "$graph" .fx.json)
  node "$cli" validate "$graph"
  node "$cli" render "$graph" --out "$tmp/$name" --strict --sweep bounds
  node "$cli" render "$graph" --out "$tmp/$name" --strict --export "$tmp/export" --format texturepacker
  cmp "$tmp/export/$name.png" "$tmp/$name/$name.sheet.png"
done
printf 'Preview directory %s\n' "$tmp"
```

各ディレクトリで `*.contact.png` と `*.contact.light.png` を開き、発光の輪郭、消え際、ループの継ぎ目を確認する。色・サイズを振った比較画像は `*.sweep.contact.png`。確認したら同じシェルで PNG だけを反映する。

```sh
cp "$tmp/export/"*.png "$dest/"
node --experimental-strip-types --test tests/orbitfall-assets.test.ts
```

## 制作時の検証

Node.js 24.22.1、macOS arm64 のヘッドレス Chromium（ANGLE / SwiftShader、RGBA16F）で全 5 グラフを描画した。`validate`、`lint --strict`、`render --strict` の警告は 0 件。既定値・色相変更・サイズ最小・サイズ最大の計 20 条件でも警告はなく、明暗の背景で各コマを目視した。既定値の全 64 コマで画像が端に接触せず、公開用 PNG と描画シートはバイト単位で一致した。5 ファイルの合計は 1,752,201 bytes。
