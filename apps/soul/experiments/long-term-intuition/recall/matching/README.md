# 第2回の照合と発生制御

[計算方針](../../../../../../discussion/ai-cohost/implementation/waves/recall-cues/wave-3-c.md) に沿い、試作直下で次を実行する。事前に元の録画 manifest、過去の固定版と手掛かりと出典対応、現在の入力、各クリップの埋め込み照合結果を生成する。合成試験だけなら資料は不要。

```powershell
node --test recall/matching/rank.test.mjs
node recall/matching/run.mjs
node recall/matching/run.mjs --verify
```

最後のコマンドは全件を再計算し、保存済みJSONとバイト単位で照合する。入力の版、SHA-256、原文と行範囲、出典対応の添字、比較点の時刻、全20条件の候補数・順序・重複、同文での順位一致、寄与元と上位5の対応も検査する。`tmp/recall/matching/` は端末内のみで使う。集計には日記のパスが含まれる。

## 比較画面から読む

- `<clipId>.json` の `points[i]` は元の比較点と同じ順序。`pointId` と `availableMs` で現在側の入力を引く。`conditions['B-III']` のように過去方式と現在方式を指定する。
- `candidates` は制御前の上位30経験。`rank` は1始まり。同点は元の経験順。`score` は会話の標準得点 `conversationZ` と画像の寄与の合計で、確率ではない。`semantic.B` 等の `raw` は最大コサイン類似度、`index` は経験内の手掛かりの0始まりの添字、`z` は全経験内での母標準得点。EではB・C両方とその標準得点の平均 `meanBC` を保存し、平均を再標準化して使う。分散ゼロの成分は0。各成分の分布は `stats` を見る。
- `visual` はⅣの有効ペアだけにある。選択された原文Aの `index`、変化前後の時刻と類似度、差 `delta`、標準得点 `z`、画像間の変化量から得た重み `weight` を収録。`contribution` を一度加えてから順位を決める。全条件の手掛かりは `past/<clipId>-sources.json` の `sourceIndices[experienceId][方式][index]` で原文と `sources` に戻る。
- `event` は[既存の発生制御](../../engine/README.md)の結果。最新の配信者発言をNFKC正規化し、同文の初出番号を全方式共通の刺激キーにした。履歴は各条件とクリップで独立。尺度4を使用するため `event.method` は全て `semantic`。方式の識別には条件キーを使う。見送り時も計算上の `contributors` は存在する。`accepted` が真の時だけ実際の採用に数える。`unadjustedScore` は慣れを加味する前の合計で、候補の生類似度とは尺度が異なる。
- `bce.III` 等にはB・C・Eの各上位5の和集合を入れる。各経験の全母集団内の3順位を残し、B・Cとも上位5にいなかったE新規を `membership: "neither"`、Eからの脱落を `inE: false` で示す。E固有のコサインはないため `E.raw` は null。

## 設定変更時に再計算する

1本分の保存済み結果を `result` とする。各方式を独立に録画の先頭から再生し、同じ設定を両側に渡す。発生制御に必要な刺激と候補はすべて保存済みで、埋め込みの再計算は不要。ブラウザで使う場合は `engine/replay.mjs` とその依存先 `memory/contributions.mjs` の相対配置を維持する。

```js
import { replay } from '../../engine/replay.mjs'

function recalculate(result, key, options = {}) {
  const rows = result.points.map(point => {
    const { event, candidates } = point.conditions[key]
    const { method, grain, timeMs, speechIndex, speechKey, frameMs, frameKey, zeroVariance } = event
    return { method, grain, timeMs, speechIndex, speechKey, frameMs, frameKey, zeroVariance,
      candidates: candidates.map(({ experienceId, rank, score }) =>
        ({ id: experienceId, experienceId, rank, score })) }
  })
  return replay(rows, options)
}

const run = recalculate(result, 'B-III', {
  sensitivity: 1 - 0.6, minIntervalMs: 10000, habituation: 0.75, halfLifeMs: 30000,
})
```

閾値は `1 - sensitivity`。閾値0でも合計が正でなければ見送る。設定変更後の採否と寄与には `run.events[i]` を参照し、集計には `run.summary` を使う。保存済みの `event` や `summary` は既定設定の記録として保持する。

## 集計の単位

比較画面の[サーバー](../server/README.md)を起動し、`node recall/matching/examples.mjs` で3本計7組の直リンクを独立したヘッドレスChromeで開ける。既定設定で録画時刻、左右の条件、首位、採否と合計、原文ダイアログを照合する。この検査ではE首位の経験がB・Cともに上位5外だった点も数える。各69点のうちⅠで15点、Ⅱで22点、Ⅲで22点、Ⅳで18点だった。BまたはCの2〜5位だった経験も含めて数える `winnerFromNeither` とは区別する。

`summary.json` の `soul` はⅡ→Ⅲを本人の発言が窓内にある点とない点に分け、`vision` はⅢ→Ⅳを集計する。`topChanged` は制御前の首位変更。`bothDifferent` は両側が採用し最大寄与の経験が変わった点。`bce` の所属別件数は比較点ごとの延べ経験数、`winnerFromNeither` はEの首位がB・Cいずれの首位とも異なる点数。

`conditions` の `topDiaries` は制御前の首位、`acceptedDiaries` は採用時の全寄与経験の会話手掛かりから辿った日記パスを各点1回まで数える。複数日記にまたがる場合は合計が点数を超える。`cueCounts.pool` は3版の延べ経験数を手掛かり本数別に数えたもの。`winners` は69点の首位に同じ集計をしたもの。配信別の点数が異なるため両者の比率差だけで本数の効果は断定できない。
