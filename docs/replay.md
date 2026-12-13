# リプレイの記録と再生

## サンプルで再生する

通常のプレイでステージをクリアするかゲームオーバーになると、結果画面に `V to replay` が出る。タイトルに戻ってからでも同じ記録を再生できる。

| 場面 | キー | 動作 |
| --- | --- | --- |
| タイトル | Enter または Space | 新しくプレイする |
| タイトル・結果画面 | V | 直近に終了したプレイを先頭から再生する |
| 再生中 | P または Esc | 一時停止する |
| 一時停止中 | P または Esc | 止めた位置から再開する |
| 再生中・再生の一時停止中・結果画面 | Enter または Space | タイトルに戻る |

再生中は右下に `REPLAY` と操作案内が出る。移動、ショット、低速移動、ボム、属性切り替えは記録された入力に従う。ウィンドウからフォーカスが外れると自動で一時停止する。戻った後は P または Esc で再開できる。

記録は同じページのメモリに 1 件だけ残る。再生を中断しても上書きされない。次のプレイが終了すると置き換わり、ページの再読み込みや開発中の content の差し替えで消える。再生操作は production ビルドにも含まれる。

## 複数面での記録

ORBITFALL は直前に終了した 1 面を再生する。[Campaign](../apps/sample-title/src/runtime/lifecycle/campaign.ts) は面の順序、現在の面、確定済みの得点を持つ。
クリア後に次の面を選んだときだけ得点を加え、再挑戦はその面の開始時点の値を使う。練習は 0 点から始まり、その面だけで終わる。

[stageRecording](../apps/sample-title/src/runtime/lifecycle/replay.ts) には、終了した面の seed、保存結果と、tick 0 から最後までの入力を渡す。
再生中の操作は記録に混ぜない。ボスの形態は通常の入力から再現できる。再生の途中で保存すると、ボスの履歴を含む feature state と再生位置が保存される。
再生を中断すると元の結果に戻る。全編の連続再生は扱わない。

## Core に渡す記録

`LoadedGame.createReplayPlayback()` は `ReplayPlayback` を受け取る。次の例は終了した `StageSession` の `serialize()` の成功値、開始時の seed、成功した各 tick の入力から記録を作る。

```ts
import type { InputFrame, ReplayPlayback, SerializedGameState } from "@danmaku-kit/core";

function recording(state: SerializedGameState, seed: string, inputs: readonly InputFrame[]): ReplayPlayback {
  const {
    coreVersion, schemaVersion, contentVersion, inputFormatVersion,
    stageId, difficulty, playerId, enabledFeatures,
  } = state;
  return {
    metadata: {
      coreVersion, schemaVersion, contentVersion, inputFormatVersion,
      stageId, difficulty, playerId, enabledFeatures, seed,
    },
    inputs,
  };
}
```

- 無入力の tick を含め、入力は tick 0 から最後の tick まで 1 件ずつ記録する。pause などの UI 操作や描画側が破棄した tick は入れない。
- `enabledFeatures` は Core が保存した順で渡す。未知の機能、重複、順序違いは再生前にエラーになる。
- Core のバージョンは SemVer で記録する。完全一致なら再現性の保証対象となる。同じメジャーバージョン内の違いは `replay.coreVersionMismatch` の警告付きで再生できる。メジャーバージョンの違い、schema、content、入力形式、有効な機能の不一致はエラーになる。
- ステージ、自機、難易度、seed は通常の `startStage()` と同じ検証を受ける。入力も有効な機能に合わせて全件検証される。

## 終了と途中再開

`createReplayPlayback(record)` の成功値が `ReplaySession` になる。描画側の固定 tick ごとに引数なしの `tick()` を一度呼ぶ。成功時の `ReplayFrame` は通常の `GameFrame` と同じ state、events、tick に `replayFinished` を加えたもの。ステージが最後の入力で終了したときにだけ true になる。その frame を表示して停止する。次の呼び出しは `replay.ended` になる。

入力が空の場合は開始時に、ステージの途中で入力が尽きた場合は最後の tick で `replay.truncated` になる。ステージ終了後も入力が残る場合は終了した tick で `replay.extraInputs` になる。

`ReplaySession.serialize()` でステージの状態に次の入力番号 `replayCursor` を加えた snapshot を保存できる。再開には元の記録も必要になる。

```ts
const saved = session.serialize();
if (saved.ok) {
  const restored = game.restoreReplayPlayback(record, saved.value);
  if (restored.ok && saved.value.replayCursor < record.inputs.length) {
    const next = restored.value.tick();
    // next.ok なら next.value.tick は saved.value.replayCursor と等しい。
  }
}
```

再開時は snapshot を保存した Core のバージョンと完全一致する必要がある。通常のステージ復元の検証に加え、記録の先頭から保存位置までを再現し、状態の一致を確認する。このため再開時の検証時間は保存位置までの tick 数に応じて増える。サンプルの一時停止は同じセッションを止めておくため、この再検証は行わない。

診断ごとの対処は[エラーガイド](content-authoring/error-guide.md#リプレイの再生と再開)を参照。開発・テスト用の `window.__DANMAKU_KIT_DEBUG_REPLAY__` は実行途中も観察できる検査用の形式で、公開 API が要求する完全な記録とは用途が異なる。
