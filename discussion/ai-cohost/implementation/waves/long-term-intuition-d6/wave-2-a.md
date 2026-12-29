# Wave 2 A　日記D6の索引と照合

[計画](../../orchestration/long-term-intuition-d6.md) ｜ [Wave 1 の契約と実測](wave-1-a.md) ｜ [対象ディレクトリ](../../../../../apps/soul/agent/src/long-term-intuition/)

- `diary_index.py` の `sentence_paragraphs(body)` は、1文段落を含めて行と文字位置を記録する。日記ごとに6文の窓を1文刻みで作り、先頭と末尾の文字位置で原文を切り出す。既存の改行正規化後の空行や文間の空白を残し、見出しや写真行は除く。出典の例は `2026-12-23.md#L3-L8:S2-S7`。行・文は1始まり、内部の `sentenceStart` は0始まり。版と候補IDは Wave 1 の契約に従う。
- 起動・更新ごとに日記から窓を投影し直す。旧索引が保持するのは文単位のキーとベクトルなので互換性を保ち、不足分のみ推論する。6文未満の日記だけに現れた文は再保存しない。破損時やモデル変更時は既存の再構築処理を使う。
- `sequence_match.py` は文ベクトルの共有行列を作り、端点と各区間の参照に行番号を使う。順位に文位置を追加。`diary-index.mjs` は契約の注記のみ変更。本文の取得には従来通り3つのIDだけを送り、原文とHEADを確認する。C に段落分割・照合の入口を共有済み。

## 検証

```powershell
Set-Location apps/soul/agent/src/long-term-intuition
& ..\..\vendor\long-term-intuition\venv\Scripts\python.exe -B -m unittest test_diary_index test_sequence_match
node --test diary-index.test.mjs
```

Python 17件合格、Node 5件合格、任意の実モデル試験1件は未実施。5・6・7文、同一行の重なり、同文の別日記や別位置、改訂、単文段落、旧キャッシュ移行、破損、書込失敗、削除、原文検証、共有行列と独立した逐次計算の一致、ワーカーの応答と参照の分離を確認した。

さらに現ロールの HEAD から通常ファイルである日記を列挙し、製品の `project` を読み取り専用で実行。147ファイル、11,459窓、12,171種類の文で Wave 1 と一致。全窓で抜粋を `sentence_paragraphs` に再入力し、6文かつ順に対応する全キーの文に一致した。HEAD は前後同一。この確認では通常索引への書き込みもGPU利用も行っていない。実モデルでの待ち時間は Wave 3 で確認する。
