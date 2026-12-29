# Wave 3 A　確定した会話から日記の一節を選ぶ

2026-12-28 ｜ [計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [受け渡し](wave-1-c.md) ｜ [ロール別索引](wave-2-a.md) ｜ [会話の観測](wave-2-b-conversation.md) ｜ [先行比較](../../../experiments/long-term-intuition-sequences.md)

[会話窓と発生制御](../../../../../apps/soul/agent/src/long-term-intuition/matcher.mjs)、[索引 API](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)、[常駐プロセス](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)、[区間の照合](../../../../../apps/soul/agent/src/long-term-intuition/sequence_match.py)を実装した。本人の推論・発声や場の稼働設定には未接続。ここでは計算と制御の試験を扱う。録画での頻度、偏り、処理負荷は C の独立再生で調べる。

## 発生まで

1. `observeLongTermConversation` の確定した発言を場・ロール・接続世代ごとに受ける。受理済みコメント、配信者・参加者、本人を時系列で扱う。本文の同一性で発言そのものを削らず、再送は正本の `seq` で除く。追記時刻が同じ行は連番順。直近30秒は終点を含み、その30秒前ちょうどは除く。2発言未満は照合しない。
2. 発言単位で `検索クエリ: ` を付けて Ruri に渡す。直前の窓に残る同じ本文を再利用し、新規の異なる本文をまとめて推論する。重複も元の位置に展開する。場・ロール・世代の交代、索引の更新では過去の会話キャッシュを引き継がない。GPU から CPU への切替で同じ窓の再利用分があればその窓を再計算する。
3. 各日記断片について全体の始点同士・終点同士のコサイン平均を40%、区間ごとの同じ平均を使う両端固定 DTW を60%として合算する。DTW は1から区間類似度を引いたコストを斜め2、縦横1で累積し、最小値を両系列の区間数の和で割って1から引く。計算は CPU。経験内で最大の断片を一つ残す。旧実験の人手の統合と Wave 2 の自動段落分割では母集団が異なるので、同じ会話でも順位や標準得点は変わり得る。
4. 旧 `tmp/recall/dtw/weights.mjs` と [標準化](../../../../../apps/soul/experiments/long-term-intuition/recall/matching/rank.mjs)に合わせ、全経験の平均と母標準偏差で標準得点 z を求めてから上位30件に絞る。経験なしと分散ゼロは別の見送り。正の z だけを `1 / (1 + (4 / z)^4)` に変換する。
5. [発生の試作](../../../../../apps/soul/experiments/long-term-intuition/engine/replay.mjs)の減衰量0.75、半減期30秒、最小間隔10秒を比較の初期値とした。今回は発言が少し変わっても同じ経験への慣れが残るよう、経験 ID ごとに直近の発生で寄与した時刻を持つ。経過 t 秒なら `1 - 0.75 × 2^(-t/30)` を掛ける。見送りでは時刻を更新しない。
6. 調整後に並べ直し、[寄与の試作](../../../../../apps/soul/experiments/long-term-intuition/memory/contributions.mjs)と同じく上位最大3経験の正の値 a、b、c を `a + (1-a) × (b/2 + c/4)` として合わせる。合計が正かつ閾値以上のときに発生候補とする。既定0.6はこの合計に使い、個々のコサイン値には適用しない。間隔の境界10秒ちょうどは許す。発生回数の下限はない。
7. 本人の発言で人との会話が一つのきっかけになる余地を残す。本人の発言を終点とし、窓内に前の発生より新しい人の発言・受理済みコメントがなければ `self-loop` で見送る。本人だけの会話窓も同様。これは自己循環への制限の一つで、本人が実際に何に反応したかの推定はしない。
8. 発生候補の調整後首位について、ロール・索引の稼働状態、版、断片、対象ファイルの現物、HEAD を再確認し、一節だけを取り出す。照合中・原文取得中に無効化された結果や追記から30秒以上遅れた結果は発生させない。この30秒は今回の照合待ちの上限。推論への保留期限は Wave 4 の担当。照合失敗・原本の変更・停止と、正常な見送りは区別する。

## 接続と計測の境界

場を開いた時点で `index.refresh(place)` の成功を確認。非同期に準備し、通常応答からは待たない。以下は受け渡しの形で、本番の接続は後続の担当。

```js
const matcher = createLongTermMatcher({
  index, place, venue, roleId, generation, threshold, now, isActive, onDiagnostic, onOccurrence
});
const stop = observeLongTermConversation({
  buffer, venue, roleId, generation, onUtterance: matcher.observe
});
// 置き場・接続・設定の交代時
stop();
matcher.close();
```

- `isActive()` は呼び出し側が現在の場・ロール・世代・設定を確認する。照合は呼び出し順に直列で進める。観測元は完了を待たず次の発言を追記できる。停止後は処理中と未着手の結果を破棄。マッチャーを閉じても共用の索引は閉じない。索引更新失敗やワーカー故障後は `refresh` で復帰させる。
- `onOccurrence` は `venue, roleId, generation, occurrenceId, seq, observedAtMs, matchedAtMs, experienceId, revision, fragmentId, date, source, excerpt` を受け取る。発生 ID は場・世代内で連番に1を足した値。本人向けは日付・出典・一節の3項目だけ。発生は本人への受領を意味しない。配送時も有効性と `index.isCurrent(place, occurrence)` を再確認する。
- `onDiagnostic` は C の[診断形式](../../../../../apps/soul/agent/src/long-term-intuition/diagnostics.mjs)で絞った観測・寄与候補・発生・見送り・破棄。本文、出典、ロール、話者、経験 ID は載せない。見送りのうち `below-threshold` は調整前から未達、`habituation` は慣れによる未達。
- 内部計測用の `await matcher.observe(utterance)` は本文を返さない。`topId` は生の首位、`acceptedId` は実際に発生した場合の調整後の首位。どちらも不透明な経験 ID。ほかに `accepted, reason, score, unadjustedScore, contributors, count, encoded, reused` と `times` を返す。`encodeMs` は窓の再構成を含む推論、`dtwMs` は全件照合・標準化・順位、`totalMs` は呼び出しからの実経過で待ち時間や発生時の原文確認を含む。初回の照合用配列作成は合計側のみ。録画時の `now` には追記時刻と同じ時計を入れる。
- 閾値比較では同一の場・時点・会話窓の `index.match(place, {venue, roleId, generation, utterances})` の Promise のみを共有できる。各時点で共有値を捨て、抑制履歴は各マッチャーが独立に持つ。2条件目以降の共有時の経過は単独処理の性能に数えない。

## 試験

[Python](../../../../../apps/soul/agent/src/long-term-intuition/test_sequence_match.py) は既存9件を含む13件合格。長さの異なる系列での経路全列挙との比較、同一経験の複数断片、上位30件を超える母集団、キャッシュ再利用・隔離・退避、ワーカーからの一節取得と変更検出を確認した。埋め込みは合成入力の代役。

[Node の発生制御](../../../../../apps/soul/agent/src/long-term-intuition/matcher.test.mjs)、[索引](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs)、B の観測は計18件合格、任意の実機試験1件は除外した。実バッファ上で照合保留中の追記・解除、重複、時刻逆行、閾値と慣れの回復、自己循環、原文取得中の失効、障害、比較時の同一入力と独立した履歴を確認した。

追加の軽量検算ではローカルの `tmp/recall/dtw/weights-events.json` の40/60条件5問について、上位3件の標準得点だけを合成 ID に割り当て、各問を別の初期状態で制御に入力した。合計は順に0.696、0.620、0.589、0.649、0.588。丸め前の値と発生可否が全件一致した。日記の分割・埋め込みから再計算した結果ではない。個人本文や録画の実機推論を使う負荷試験はこの担当では行っていない。

```powershell
Set-Location apps/soul/agent
../experiments/long-term-intuition/tmp/vision/venv/Scripts/python.exe -B -W error -m unittest discover -s src/long-term-intuition -p 'test_*.py'
node --test src/long-term-intuition/diary-index.test.mjs src/long-term-intuition/matcher.test.mjs src/mind/long-term-conversation.test.mjs
```
