# Wave 1 A　前日版と出典の独立レビュー

**判定は合格。初回レビューで修正指摘なし。** [計画](../../orchestration/recall-cues-wave-plan.md)と[読み合わせ](../../../cognition/recall-cues.md)に沿い、[固定処理](../../../../../apps/soul/experiments/long-term-intuition/recall/past/freeze.mjs)、[試験](../../../../../apps/soul/experiments/long-term-intuition/recall/past/freeze.test.mjs)、[引き渡し手順](../../../../../apps/soul/experiments/long-term-intuition/recall/past/README.md)と実資料を確認した。

## 版の境界と原本

試作直下で `node --test memory/prepare.test.mjs recall/past/freeze.test.mjs` を再実行し、7件すべて合格。日本時間の当日0時、後日版、1か月前の代用、時刻逆転、欠損・改変の拒否と、改訂前後の区別を確認した。`node recall/past/freeze.mjs --verify` でも、日記 Git から再取得した3版と保存ファイルがすべて一致した。

独立に日記 Git で `git rev-list --first-parent -1 --before=<配信日0時の1秒前のUnix秒> HEAD` を実行し、各版を照合した。`git ls-tree -rz` のパスと blob、出典のコミットとパス、本文日付を延べ358件確認した。前回の `tmp/memory/<clipId>/previous-day.json` の全項目が一致し、今回の書込先は `tmp/recall/past/` に限られている。

| 配信 | 前日末の版 | 本文 | 初出 | 欠落 |
|---|---|---:|---:|---:|
| ELDEN RING | `3e7671a` | 114 | 114 | 0 |
| エンドフィールド | `16e9b7b` | 119 | 5 | 0 |
| アークナイツ | `1db755c` | 125 | 6 | 0 |

## 加工への引き渡し

配信日順に既出の blob を除いた一覧が各版の `firstSeenBlobs` に一致した。個別ファイル125件は当該版の LF 化した本文と一致。生成物128件は `git check-ignore` の検査に通り、追跡済みファイルも0件だった。

初出を blob で区別する判断は妥当。同じ体験を別の本文で語った場合の重複は後続の確認対象となる。後の版の情報が加工時に混ざらないように、各担当には初出一覧で指定した本文だけを渡す。今回の欠落0件は対象資料についての確認で、未記録の経験については分からない。
