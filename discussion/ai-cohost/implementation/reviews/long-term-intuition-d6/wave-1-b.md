# Wave 1 B　境界試験設計の独立レビュー

判定は合格（1回目）。[設計](../../waves/long-term-intuition-d6/wave-1-b.md)を[合意](../../../cognition/long-term-intuition-live.md)・[計画](../../orchestration/long-term-intuition-d6.md)・現行の matcher、runtime と各試験に照合した。

- 7・8・9発言、120秒未満、処理失効30秒、発生間隔10秒、自己反応、更新・停止時の扱いを分けて検証できる。発生時の最大3寄与だけを記録し、補正後の首位を原文確認する設計も現行と整合する。
- 素点0.5の30秒後は重複0・1・5・6文で順に0.5、0.46875、0.34375、0.3125。60秒前の完全重複と30秒前の1・5文重複の最大を使うとそれぞれ0.40625、0.34375。独立計算と一致した。
- リポジトリ直下で `node --test apps/soul/agent/src/long-term-intuition/matcher.test.mjs apps/soul/agent/src/long-term-intuition/runtime.test.mjs` を再実行し、現行15件全件合格。GPU未使用。

W1の残差分なし。Aのファイル単位の改訂識別子（scope・path・blob）と0始まりの `sentenceStart` はW2の契約。現行の `diary_index.py` は抜粋を改訂識別子に含むため、W2で新契約の実装と模擬候補の移行を確認する。
