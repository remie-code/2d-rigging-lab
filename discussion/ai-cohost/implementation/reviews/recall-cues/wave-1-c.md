# Wave 1 C　共通形式の独立レビュー

ループ 1 / 1。担当範囲は合格。現在側の生成後に全6ファイルの統合確認が残る。

## 設計適合

[計画の Wave 1](../../orchestration/recall-cues-wave-plan.md) と [読み合わせ](../../../cognition/recall-cues.md) に沿って、実験ディレクトリの `recall/contract/` に新規追加された README.md、contract.mjs、contract.test.mjs、verify.mjs を確認した。配信日とクリップを双方の資料に結び、版、出典、欠落欄を要求する。元発言の開始・終了・利用可能時刻はクリップ内の整数ミリ秒。比較点の順序・発言・話者・時刻は元の記録と照合し、補完による置き換えや増減を検出する。検証は読み取り専用で、本文は記録しない。

## 試験と結果

`apps/soul/experiments/long-term-intuition` で独立に再実行した。

- `node --test recall/contract/contract.test.mjs` は6件中6件合格。録画の開始位置、元資料との不一致、時刻・話者の不正、共通必須欄、比較点の入れ替え・重複、本文を伏せた差分検出を確認。
- `node recall/contract/verify.mjs --manifest-only` は arknights 28件、elden 12件、endfield 29件、計69件合格。
- `stimuli/clips.json` の全3本に対して `verifyArtifact('past', artifact, clip)` を実行し、過去側3件の共通形式が合格。
- `node recall/contract/verify.mjs` は現在側の arknights.json 未生成で停止。生成後に同じコマンドで統合確認する。

## 裁量と残差分

比較点の識別子はクリップIDと0始まりの添字をコロンでつなぐ。3本ごとの件数を固定する判断は第1回との比較に適合する。出典の妥当性と前日版の選定はA、補完発声の完了・重なり・末尾越えはBの検証範囲。共通形式の要修正点はなし。
