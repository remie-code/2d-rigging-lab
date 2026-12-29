# Wave 1 A　各配信の前日末に残っていた日記

[計画](../../orchestration/recall-cues-wave-plan.md) ／ [前回の出典](../long-term-intuition/wave-1-a.md) ／ [実行手順と形式](../../../../../apps/soul/experiments/long-term-intuition/recall/past/README.md) ／ [独立レビュー](../../reviews/recall-cues/wave-1-a.md)

日本時間の配信日午前0時を含めずに日記 Git の第一親を遡った。前回の前日版と同じコミット・本文一覧を採用した。表の初出はこの3版を時系列に並べて初めて現れる blob を指す。

| 配信日（2026年） | 録画 | 版 | 採用本文 | 初出 | 初出の長さ（UTF-16単位） |
|---|---|---|---:|---:|---:|
| 12/16 | ELDEN RING | `3e7671a` | 114 | 114 | 344,196 |
| 12/19 | エンドフィールド | `16e9b7b` | 119 | 5 | 16,727 |
| 12/21 | アークナイツ | `1db755c` | 125 | 6 | 25,834 |

対象の延べ358本文に保留・欠落はなかった。日記に残らなかった出来事や気持ちは判定できない。重複を除く125本文は386,757 UTF-16単位。これは原文の量で、経験の数とは異なる。

試作直下で `node --test memory/prepare.test.mjs recall/past/freeze.test.mjs` が7件合格。`node recall/past/freeze.mjs` で生成後、`node recall/past/freeze.mjs --verify` で3版を日記 Git と再照合した。原文と出典のある3版の JSON と125本文は Git 管理外。

## 次の加工に渡す範囲

版ごとの `firstSeenBlobs` を使って担当を分け、履歴を引き継がない Astra に `documents/<blob>.txt` の該当本文だけを渡す。配信情報や刺激は渡さない。少数例で原文への参照・複数の流れ・気持ちの根拠・仮説の区別を点検した後に展開する。加工済みの本文を再利用する際は各版の出典一覧にあるものだけを使う。
