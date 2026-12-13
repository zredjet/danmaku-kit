# ORBITFALL の効果音

このフォルダーの `*.se.json` が編集用の原本。segraph で合成した 10 個の WAV を [public/assets/audio](../../public/assets/audio/) に置く。ゲームでは `se.shot` のように `se.` とファイル名を組み合わせたキーで再生する。外部の録音やサンプルは使っていない。

出撃の D・E・A・D を、帰還時は D・F♯・A・E・D の明るいフレーズで受ける。決定音も D・A の二音にした。警報は三全音を下降する二つのパルス、自機の被弾は途中でもう一度崩れ落ちる音で区別する。射撃の芯は下降させ、短く上昇する倍音を薄く重ねた。

## 再生成と照合

生成時は [segraph](https://github.com/zredjet/segraph) のコミット `19820dd7e6dc4904eaad296d08edfdfa7eb3f993` のビルド済み CLI と Node.js 24.22.1 を使用した。次の例はこのゲームのリポジトリルートで実行する。先に `SEGRAPH_ROOT` をビルド済み segraph のディレクトリに設定しておく。

```sh
set -eu
cli="${SEGRAPH_ROOT:?}/packages/cli/dist/segraph.js"
src=apps/orbitfall/graphs/audio
wav=apps/orbitfall/public/assets/audio
out=$(mktemp -d)
for graph in "$src"/*.se.json
do
  node "$cli" validate "$graph" --strict
done
node "$cli" render "$src" --out "$out" --strict --layers
node "$cli" audit "$src" --max-lead-ms 2 --max-mono-loss 2 --min-score 90 --strict
for graph in "$src"/*.se.json
do
  name=$(basename "$graph" .se.json)
  cmp "$out/$name/$name.wav" "$wav/$name.wav"
done
```

編集には `node "$cli" editor "$src"` を使える。各グラフの `params` に音程、質感、音量、乱数の種があり、`vars` に発音時刻や長さの計算をまとめている。調整後に採用するときは、照合用の `cmp` を `cp "$out/$name/$name.wav" "$wav/$name.wav"` に置き換える。診断画像や統計は一時フォルダーに残る。

## 検証メモ

32 kHz、リニア PCM 16 bit、ループなし。頻繁に重なる短い音と警報はモノラル、左右に広がる四音はステレオにし、合計 636,280 バイトに収めた。表の数値はゲーム側のゲインを掛ける前の segraph の解析値。

| ファイル | 用途 | 長さ ms | ch | LUFS | True Peak dBTP |
| --- | --- | ---: | ---: | ---: | ---: |
| shot.wav | 自機ショット | 64 | 1 | −28.4 | −18.3 |
| hit.wav | 命中 | 75 | 1 | −26.9 | −15.0 |
| burst.wav | 小型機の撃破 | 284 | 1 | −24.1 | −9.1 |
| damage.wav | 自機の被弾 | 444 | 1 | −21.7 | −8.9 |
| bomb.wav | ボムの光輪 | 861 | 2 | −21.7 | −8.5 |
| warning.wav | 接近警報 | 608 | 1 | −22.5 | −10.8 |
| clear.wav | ステージクリア | 1324 | 2 | −21.9 | −7.8 |
| launch.wav | 出撃 | 810 | 2 | −21.5 | −7.0 |
| boss.wav | 大型機の崩壊 | 1150 | 2 | −21.3 | −4.7 |
| select.wav | 決定 | 170 | 1 | −24.5 | −12.4 |

- 全件で `validate --strict` と `render --strict` が成功。先頭無音は最大 0.3 ms、モノラル化による低下は最大 0.1 dB、電話帯域での低下は最大 4.1 dB。並列描画と 1 ジョブでの再描画は全件で WAV のバイト列が一致した。
- 波形、スペクトログラム、レイヤー別と冒頭拡大のシートを確認した。射撃は毎秒 20 回の連射に合わせて実効長を 48.5 ms に短縮した。命中音のガラスの共鳴は音程を下降させ、同じ周波数の反復を抑えた。
- 3 秒間、50 ms ごとに射撃、200 ms 後から同じ間隔で命中、500 ms 後から 250 ms ごとに撃破を加えた。さらに 1 秒でボム、1.5 秒で大型機撃破とクリアを同時に加算すると、元の PCM のサンプルピークは −2.52 dBFS。ゲーム側のゲイン 0.72 を掛けると約 −5.38 dBFS になる。これは合成した試験条件での値で、実機ごとの音量や聞こえ方は別途調整できる。
