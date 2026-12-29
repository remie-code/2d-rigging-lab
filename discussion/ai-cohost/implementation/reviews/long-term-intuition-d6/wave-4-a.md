# Wave 4 A　通常索引と自動更新の独立レビュー

**判定　合格（1回目）**。[計画](../../orchestration/long-term-intuition-d6.md)の実機確認準備について[現状報告](../../waves/long-term-intuition-d6/wave-4-a.md)を検証した。

- `apps/soul/agent` で専用環境の `python -B tmp/d6-w4/check.py` を読み取り専用で再実行。モデル版の計算は製品の `ruri_worker.py` と一致。通常索引は38,078,322バイト、12,142文、検証結果は `update`。日記 HEAD と索引のハッシュは前後で同一だった。
- 現在の147ファイルから11,459窓と12,171種類の文を確認。再利用12,134文、追加37文、除去8文で、[Wave 3](../../waves/long-term-intuition-d6/wave-3-a.md) の複製更新記録 `tmp/d6-w3/probe.txt` と一致。
- `long-term-venue.mjs` の接続条件、`runtime.mjs` の初回準備と更新、`diary_index.py` の差分推論と原文再確認を点検。新コードで対象の場に接続した際に自動更新できる。

要修正事項なし。通常索引は未更新。稼働中の場と設定は変更せず、GPU の再実行、実際の配送、本人の反応の確認は行っていない。
