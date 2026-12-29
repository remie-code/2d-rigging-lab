# Wave 3 A　経験ごとの寄与の独立レビュー

**判定は合格。レビュー1回、要修正なし。** [計画](../../orchestration/long-term-intuition-wave-plan.md)と[合意](../../../cognition/long-term-intuition.md)に照らし、[担当記録](../../waves/long-term-intuition/wave-3-a.md)、[寄与の計算](../../../../../apps/soul/experiments/long-term-intuition/memory/contributions.mjs)、[単体試験](../../../../../apps/soul/experiments/long-term-intuition/memory/contributions.test.mjs)、[実資料の検査](../../../../../apps/soul/experiments/long-term-intuition/memory/verify-contributions.mjs)、[説明](../../../../../apps/soul/experiments/long-term-intuition/memory/README.md)を確認した。

## 再生処理との照合

試作直下で `node --test memory/*.test.mjs` の14件が合格した。今回の5件は同点の順序、代表と重複の関係、最強一件と件数上限の違い、合計の上限、空・ゼロ・飽和・不正値を含む。`node memory/verify-contributions.mjs` で6版、4方式、3粒度の実資料を読み取った。

さらに[共通の読み込み処理](../../../../../apps/soul/experiments/long-term-intuition/matching/load.mjs)の `loadPair` で各版の分布を使い、[再生処理](../../../../../apps/soul/experiments/long-term-intuition/engine/replay.mjs)を慣れ0、最小間隔0ミリ秒、境目0.6で実行した。独立計算では正の標準得点を方式ごとの尺度で0〜1に換算し、先に各経験の最高点を取り出した後で経験間の順位を決めた。

- 全6,642行、420,225候補で最強一件と重なりの両方を照合した。合計は0〜1に収まり、各加点と合計の計算差はすべて1兆分の1未満。代表のID、順序、見送り理由、重複元のID、境目を越えたかどうかが一致した。全候補を同じ版・粒度の経験一覧に戻せた。
- 正の点の重複を含む行は4,361行。重なりによって初めて0.6に届いたのは764行。同一時刻に複数の方式・粒度を試しているため、これを配信中の発生回数には換算できない。
- アークナイツの前日版、発言の意味、連続した出来事で、区間219.872秒は最強0.523176、重なり0.639419。12月12日の57行と59行は同じ近接の組に入り、59行は加点されなかった。266.016秒は最強0.364065、重なり0.488029。11月14日の再話の `duplicateOf` が11月11日の会話を指し、1か月前の版でも同じ対応を確認した。

## 裁量判断と検証の範囲

既定3経験、首位から1までの余地に次点の半分と3位の4分の1を掛けて加える選択は、重なりを比較するための仮定。近接に基づく経験の区切り、照合時の候補数の上限、本人が感じる強さとの対応は[担当記録](../../waves/long-term-intuition/wave-3-a.md)の制約を引き継ぐ。

実資料の検査が直接読む照合行には、共通の読み込み時に付く `zeroVariance` がまだない。該当するエンドフィールド旧版の3行は、区間49.856秒の語の一致の3粒度で、すべて候補0件。再生処理でも `no-candidates` が優先され、今回の集計に影響はなかった。
