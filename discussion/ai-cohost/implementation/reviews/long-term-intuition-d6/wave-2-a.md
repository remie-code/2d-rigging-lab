# Wave 2 A　D6 索引の独立レビュー

**判定　合格（1回目）**。[計画](../../orchestration/long-term-intuition-d6.md)と[契約](../../waves/long-term-intuition-d6/wave-1-a.md)に照らし、[変更内容と試験](../../waves/long-term-intuition-d6/wave-2-a.md)を確認。

- 製品ディレクトリは未追跡のため、Python は Wave 1 の保存版と `git diff --no-index` で比較。日記ごとの6文窓、1文段落、同一行内の異なる窓の出典、版・位置の分離、文行列の共有、既存キャッシュからの再投影を確認。Node から原文を得る際の3項目参照と HEAD 検証は維持されている。
- 製品ディレクトリで専用環境の `python -B -m unittest test_diary_index test_sequence_match` は17/17件、`node --test diary-index.test.mjs` は5件合格。GPU を使う任意の実モデル試験1件は除外した。
- 日記の HEAD を固定して読み取り専用で再検証。製品の文分割関数とは別に、従来の文境界正規表現で1文段落も含めて行ごとに分割。147ファイル、11,459窓、12,171種類の文を確認した。全窓で元ファイルの対象6文、文キーから戻した6文、抜粋を分割した6文が順序まで一致。候補IDも契約通りで、前後の HEAD は同一。

要修正事項なし。実モデルでの待ち時間は Wave 3 の確認対象。
