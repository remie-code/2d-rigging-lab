# Wave 1 A　配信前の記憶の独立レビュー

**判定は合格。レビュー1回、要修正なし。** [実験計画](../../orchestration/long-term-intuition-wave-plan.md)と[二人の合意](../../../cognition/long-term-intuition.md#読み合わせ後の合意)に照らして、[生成処理](../../../../../apps/soul/experiments/long-term-intuition/memory/prepare.mjs)、[試験](../../../../../apps/soul/experiments/long-term-intuition/memory/prepare.test.mjs)、[再現手順](../../../../../apps/soul/experiments/long-term-intuition/memory/README.md)、[担当記録](../../waves/long-term-intuition/wave-1-a.md)とローカルの6組を確認した。

## 当時の版と本文

[配信日](../../../../../apps/soul/experiments/long-term-intuition/stimuli/clips.json)を前提に、日記Gitの全509コミットから日本時間の締切を過ぎていない最新の版を独立に選んだ。確認時のHEADは `913d2ad`。浅い複製ではなく、マージは0件。各締切の翌日0時ちょうどを除外した。

| 録画 | 1か月前 | 配信前日 |
|---|---|---|
| アークナイツ | 11/20末 `a3da73f` 59本 | 12/20末 `1db755c` 125本 |
| ELDEN RING | 11/15末 `f9b38a5` 51本 | 12/15末 `3e7671a` 114本 |
| エンドフィールド | 11/18末 `1efb907` 53本 | 12/18末 `16e9b7b` 119本 |

- 全6組でコミット、時刻、対象日が一致した。各版の `git ls-tree -r` から先頭がアンダースコアのファイルを除いたMarkdownの全パスと、資料のパスが一致した。配信当日や締切より後の日付の本文は0本。各録画の二時点で共通するパスのblob IDも一致した。
- 生成処理から独立に `git cat-file --batch` に `<commit>:<path>` を渡し、延べ521本、重複を除く125個のblobを照合した。各組15本に改行差があり、LFに揃えると全文が一致した。前後の空行を含め、同じ版の行を参照できる。
- 日記側に書き込みを行う処理はない。6つの出力先すべてが `git check-ignore` の対象で、生成前にも除外を検査する。確認中に日記のHEADは変わらず、日記の作業ツリーに差分はなかった。

## 試験と裁量判断

Windows、Node.js 24.19.0、Git 2.49.0.windows.1で試作直下から `node --test memory/prepare.test.mjs` を実行し、4件中4件合格。月末・年越し・うるう日、両締切の秒境界、同名別パス、過去の配置、改行と前後、後日の追記の除外、対象版や本文の欠損、時計の逆転、blob欠損を確認した。取得できない版を未来の版で埋める処理はない。

1か月前は配信前日から暦で戻し、該当日がない月は月末を使う。日記側は第一親をたどり、コミット時刻が逆転すれば停止する。今回の履歴でこの選択による欠落はなかった。実配信日の根拠はBの担当で、日付が変わった場合は資料を再生成して照合し直す。
