# Content の最小の例

content を書き始めるときの最小の例。`game-definition.yaml` と `content/` がそのまま 1 つの content として validate-content を通り、入力のない自機でも stage を clear まで進められる（`tests/content-authoring-examples.test.ts` が確かめる）。file 名は id の namespace を除いた部分にそろえる（`enemy.example` は `enemies/example.yaml`）。field の意味は各 file の comment と `docs/design.md` の各節を見る。

```sh
npm run validate-content -- --game-definition docs/content-authoring/examples/game-definition.yaml --content-root docs/content-authoring/examples/content --format human
```

| file | 内容 |
| --- | --- |
| `game-definition.yaml` | schema の version、有効な機能、既定の自機・属性規則・rank 規則、content の version |
| `content/assets/manifest.yaml` | asset manifest。content の `asset` が参照する key、runtime が読む file の path、連番エフェクトの `sheet` |
| `content/players/example.yaml` | 自機。ボム、初期属性と切替順、移動の速さ、被弾とグレイズの判定、lives と被弾後の無敵、shot |
| `content/bombs/example.yaml` | ボムの消費数と所持数、無敵時間、弾消し、加点、ダメージ、イベント |
| `content/affinities/example.yaml` | 属性 2 種の名前、同属性・逆属性の衝突結果、切替間隔 |
| `content/rank/example.yaml` | rank の初期値と範囲、得点・被弾・ボム使用による変化と弾幕への反映 |
| `content/player-shots/example.yaml` | 自機の shot。発射の間隔、速度、寿命、damage |
| `content/bullets/example.yaml` | 敵弾。当たり判定と sprite（向きと速さは pattern が決める） |
| `content/enemies/example.yaml` | 敵。hp、score、撃破で落とす pickup（`drops`） |
| `content/paths/example_dive.yaml` | 敵の移動 path。等速の segment と、sine の揺れ（`offset`） |
| `content/patterns/example_aimed.yaml` | 敵の pattern。`wait`、自機を狙う `fire` と `fan`、`loop` |
| `content/patterns/example_ring.yaml` | 敵の pattern。`repeat`、`radial`、`stream`、stage の difficulty で分ける `if` |
| `content/pickups/example.yaml` | pickup（pickup feature）。回収の半径、吸い寄せの半径、score |
| `content/stages/example.yaml` | stage。difficulty と、tick ごとに敵を出す timeline |

`graze` を有効にする場合は、すべての自機に `graze.radius` と `graze.oncePerBullet` を指定する。`graze` 用の directory は作らない。無効にする場合は `enabledFeatures` の `graze` と、自機の `graze` を一緒に外す。

自機と敵弾の中心間の距離が、被弾する距離より大きく、`graze.radius` と敵弾の半径の合計以内ならグレイズになる。被弾後の無敵中はグレイズを数えない。

個別の機能を無効にするには、`enabledFeatures` から該当の名前を外し、それを使う設定も外す。

- `bomb` を外すときは自機の `bomb` と rank の `modifiers.bombUse` を外す。敵弾に `clearOnBomb` を残すと警告が出る。
- `affinity` を外すときは `defaultAffinityRulesId`、自機の `initialAffinity` と `availableAffinities` を外す。敵と敵弾の `affinity` は省略するか `none` にする。
- `rank` を外すときは `defaultRankRuleId` を外す。
- 無効な機能の定義ファイルは読み込んでも使わず、警告が出る。

例にない形:

- pattern は `steps` の代わりに、spawn した tick に 1 度だけ撃つ `fireOnSpawn`（`bullet`、`offset`、`velocity`）でも書ける。
- `fire` の `origin` は発射元で、今は敵の位置（`self`）だけを取る。
- 面の `boss` は、登場予告と撃破条件、任意の HP 別の攻撃を指定する。設定方法は下の「ボスの設定」を参照。
- asset manifest の entry は `required: false` と `fallback`（別の asset の key）で、読めなかったときの代わりを決められる。

sample title の content（`apps/sample-title/content/`）は、これらを組み合わせて遊べる長さにした例になる。

## ボスの設定

自分のホストで `@danmaku-kit/core/features/boss` の `bossFeature` を Core に登録し、game-definition の `enabledFeatures` に `boss` を追加する。ボスを置く面だけ、stage の `timeline` と同じ階層に `boss` を書く。ボス専用の directory は不要。

たとえば [stage.example](content/stages/example.yaml) なら、`enemy.example` の登場を tick 60 の 1 回だけにするため tick 120 の項目を削除し、次の設定を追加する。

```yaml
boss:
  enemy: enemy.example
  warningTicks: 60
  phases:
    - { id: opening, hpTo: 5, pattern: pattern.example_aimed }
    - { id: final, hpTo: 0, pattern: pattern.example_ring }
```

- `enemy` はこの面の timeline に 1 度だけ出す。別の面では通常の敵としても使える。`warningTicks` は予告から登場までの tick 数で、0 以上、登場 tick 以下の整数。例では tick 0 に予告が出る。0 を指定すると予告を省く。
- `phases` を省くと登場時の pattern を使い続ける。指定する場合は 1〜64 形態とし、各 `id` に重複しない空白以外の文字を含む名前を付ける。全形態で `steps` のある pattern を使い、先頭は登場時と同じものにする。
- `hpTo` は各形態の HP の下限。初期 HP より小さい値から順に下げ、最後を 0 にする。例では HP 10 で登場し、5 以下になると次の tick から 2 番目の pattern を先頭から実行する。発射済みの弾は残る。同じ tick に複数の境界を越えても最後の HP に応じた形態へ 1 度だけ切り替わる。撃破したときは切り替えない。
- ボスを撃破し、通常のクリア条件も満たすとその面をクリアする。ボスが生きたまま画面外で path を終えて退場するとゲームオーバーになる。この例の退場をなくすには [path.example_dive](content/paths/example_dive.yaml) の末尾の下降区間を削り、画面内で停止させる。

## 連番のエフェクト

manifest の `version: 1` で、`type: effect` の PNG に `sheet` を指定できる。静止画は従来どおり `type: sprite` を使う。連番の場合は [fx.spark の例](content/assets/manifest.yaml) のように、次の全項目を指定する。

- `width` と `height` は 1 コマの幅と高さ（px）、`columns` は列数、`frames` は総コマ数。すべて正の整数で、列数は総コマ数以下にする。
- 余白やコマの間隔は空けず、左上から右へ、行末で次の行へ進む。画像の幅は `width × columns`、高さは `height × ceil(frames / columns)`。最終行の右側に余ったコマは再生しない。
- `fps` は 1〜60 の整数。`loop` は繰り返し再生するなら `true`、1 回だけなら `false`。表示側の時計が 60 Hz なら `floor(経過 tick × fps / 60)` が 0 始まりのコマ番号になる。例の 8 コマは 24 fps で 20 tick 分。
- `anchor` は表示位置に重ねる基準点（px）。コマの左上からの `x` は 0〜`width`、`y` は 0〜`height` の範囲で、小数も指定できる。

validate-content は YAML の設定を検証する。実ファイルは共通の Vite プラグインがビルド時に PNG ヘッダーと画像寸法を照合する。寸法が違うと、必須画像はビルドに失敗し、任意画像は警告が出る。読み込み失敗時に別のシートへ代替した場合は、代替先のコマ寸法、再生速度、基準点を使う。
