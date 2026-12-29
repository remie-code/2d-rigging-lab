# Wave 3 A　日記照合と発生制御の独立レビュー

**判定は合格。ループ 1 / 1。** [計画](../../orchestration/long-term-intuition-live-wave-plan.md)、[受け渡し](../../waves/long-term-intuition-live/wave-1-c.md)、[ロール別索引](../../waves/long-term-intuition-live/wave-2-a.md)を基準に、[作業報告](../../waves/long-term-intuition-live/wave-3-a.md)と実装4ファイル、試験3ファイルを確認した。要修正の差分なし。

## 設計適合

- [照合](../../../../../apps/soul/agent/src/long-term-intuition/sequence_match.py)は各断片の全体両端40%と区間両端DTW60%を合わせ、経験内で最大の断片を残す。全経験の最大値を[母標準偏差で標準化](../../../../../apps/soul/experiments/long-term-intuition/recall/matching/rank.mjs)して上位30件を返す。発言は順序と重複を保ち、直前の窓の同文を再利用する。場・ロール・世代・索引の変更や推論装置の切替をまたぐ再利用を避けている。
- [発生制御](../../../../../apps/soul/agent/src/long-term-intuition/matcher.mjs)は確定した直近30秒の2発言以上を扱う。正の標準得点を変換し、慣れで調整した後に再順位付けする。[上位3件までの寄与](../../../../../apps/soul/experiments/long-term-intuition/memory/contributions.mjs)を合わせた値に既定0.6を適用する。再送、入力不足、候補なし、分散ゼロ、閾値未達、慣れ、最小間隔、本人だけの循環を区別する。
- [Node 側](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)と[ワーカー](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)は順位の取得と一節の読出しを分ける。発生時は首位の経験・版・断片、原本と HEAD を確認する。場の有効性と期限は照合後と読出し後に再確認する。診断に本文、出典、話者、ロール、経験 ID は残らない。発生通知には受け渡し用の識別子と時刻があり、本人向けの一節には理由や得点を添えない。
- [C の再生](../../../../../apps/soul/experiments/long-term-intuition/live-replay/replay.mjs)は同時点の同一入力で照合結果だけを共有できる。閾値ごとに発生・慣れの履歴を分け、本人への通知先を指定していない。

## 試験適合と結果

[作業報告の再現手順](../../waves/long-term-intuition-live/wave-3-a.md)を使い、実機試験を無効にして独立に再実行した。

| 対象 | 結果 |
| --- | --- |
| [照合](../../../../../apps/soul/agent/src/long-term-intuition/test_sequence_match.py)と既存の Python 索引試験 | 4件と9件、計13件合格。経路全列挙、複数断片、母集団、キャッシュ、版確認を含む。 |
| [発生制御](../../../../../apps/soul/agent/src/long-term-intuition/matcher.test.mjs)・[索引](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs)・[会話観測](../../../../../apps/soul/agent/src/mind/long-term-conversation.test.mjs) | 9件・3件・6件の計18件合格。実機1件を除外。正本への追記を照合が待たせず、解除後は処理中と未着手の双方から配送されないことも確認。 |

追加の軽量検算では乱数種 20261228 の合成単位ベクトルで、55断片・41経験、発言数2〜12の11窓を[先行計測](../../../../../apps/soul/experiments/long-term-intuition/recall/live/bench.py)と比較した。各窓の上位30件の経験順、類似度、標準得点が一致した。また、[先行の発生制御](../../../../../apps/soul/experiments/long-term-intuition/engine/replay.mjs)の履歴キーを固定し、合成80発言で調整前後の得点、判定、理由が全件一致した。模擬した GPU から CPU への切替時は窓の2発言を再計算した。照合中のロール交代・無効化・期限切れでは原文読出しと配送がいずれも0件だった。

旧5問は保存済みの40/60条件の上位3件の標準得点だけを合成 ID に割り当て、毎回初期状態から再検算した。発生得点は順に 0.696、0.620、0.589、0.649、0.588。丸め前の値も発生可否（発生、発生、見送り、発生、見送り）も全件一致した。旧日記の再推論は行っていない。

## 裁量と残件

慣れは発言内容が変わっても経験単位で維持する。本人の発言は、人の新しい発言や受理済みコメントが窓に含まれる場合に次の発生を完結できる。最小間隔10秒、半減期30秒、照合待ちの期限30秒は今回の比較条件。旧実験と日記の分割単位が異なるため、計算式の一致から実運用の発生頻度は推定できない。

実機負荷測定は再実行していない。Wave 4 では呼び出し側が場・ロール・世代・設定の交代時に購読とマッチャーを閉じる。配送直前の `isCurrent` と期限、故障後の再更新、推論への受領と破棄は接続後に確認する。発生は本人による受領や発声を示さない。
