# Wave 1 C　比較点と共通形式

[Wave 1 の計画](../../orchestration/recall-cues-wave-plan.md)に沿い、A・Bと[資料の形式](../../../../../apps/soul/experiments/long-term-intuition/recall/contract/README.md)を合意した。両側にクリップID、配信日、形式と資料の版、出典、欠落を持たせた。比較点のIDはクリップIDと元発言の0始まりの添字から作った。時刻はクリップ先頭からの整数ミリ秒で、各発言の利用可能時刻に比較する。補完は69点に加えない。

Gnomeが `recall/contract/` の形式、検証処理、CLI、試験を追加し、[独立レビュー](../../reviews/recall-cues/wave-1-c.md)は1回で合格。レビュー時に未生成だった現在側3本を受領後、全6ファイルの統合検証も合格した。

`apps/soul/experiments/long-term-intuition` で次を実行した。

| コマンド | 結果 |
| --- | --- |
| `node --test recall/contract/contract.test.mjs` | 6件中6件合格 |
| `node recall/contract/verify.mjs --manifest-only` | 元の3本、69件合格 |
| `node recall/contract/verify.mjs` | 元資料と過去・現在の双方で arknights 28、elden 12、endfield 29、計69件合格 |

前日版と出典の実質的な確認はA、補完発声の採否と完了の検証はBが担当。Cの判定範囲では残課題なし。
