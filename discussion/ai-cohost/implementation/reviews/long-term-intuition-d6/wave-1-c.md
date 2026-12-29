# D6 Wave 1 C　独立レビュー

初回で合格。[計画](../../orchestration/long-term-intuition-d6.md)と[先行実験](../../../experiments/long-term-intuition-windows.md)に照らし、旧 windows.py、d6.py、d6run.mjs の地点選択・候補・判定履歴と[再生の記録](../../waves/long-term-intuition-d6/wave-1-c.md)を確認した。

リポジトリ直下で `node apps/soul/experiments/long-term-intuition/live-replay/check-d6-baseline.mjs` を再実行。24条件 × 1,726地点の全41,424判定が一致。保存結果の独立集計でも8発言・0.70の通過265件は発生182、間隔54、自己反応14、慣れ15に分かれた。

製品から独立した再生で旧条件を固定する判断は妥当。SHA-256照合対象3ファイルは `git check-ignore` で管理外と確認。埋め込み・DTWは保存済み候補を使用し、5発言の独立例は保存値の照合まで。W1の残差分なし。
