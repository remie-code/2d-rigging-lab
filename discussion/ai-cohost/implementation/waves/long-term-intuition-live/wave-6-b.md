# Wave 6 B　通常応答の待ち時間と検索・発話の回帰

[共通仕様](wave-1-c.md) ｜ [推論への接続](wave-4-b.md) ｜ [Wave 4 B の独立レビュー](../../reviews/long-term-intuition-live/wave-4-b.md) ｜ [場の接続](wave-4-c.md) ｜ [設定と診断](wave-5-c.md)

**照合と日記の版確認をそれぞれ未解決のままにしても、通常の手動応答は先に完了した。** 長期直観の単独推論がすでにモデルを使用しているときは、手動応答を1件保留し、単独推論の終了後に一度だけ再開した。新規6件と既存273件が合格した。

## ローカルでの比較

[合成試験](../../../../../apps/soul/agent/src/mind/long-term-response-latency.test.mjs)を単独実行した1回の値。単位は ms。差は同じ百分位での ON から OFF を引いた値で、各対の差の百分位ではない。

| 計測開始から `session.ask` の冒頭まで | 百分位 | 長期直観 OFF | 長期直観 ON | 差 |
|---|---|---:|---:|---:|
| 正本への2件目の追記直前 | p50 | 0.0314 | 0.0439 | +0.0125 |
| 正本への2件目の追記直前 | p95 | 0.0554 | 0.0588 | +0.0034 |
| 通常の手動発火要求直前 | p50 | 0.0296 | 0.0400 | +0.0104 |
| 通常の手動発火要求直前 | p95 | 0.0532 | 0.0535 | +0.0003 |

- 各標本で配信の場を作り、[共通の合成会話](../../../../../apps/soul/agent/src/long-term-intuition/fixtures.mjs)の人の発言を先に追記した。視聴者の発言を追記し、直後に画像なしの手動発火を要求した。場の起動と最初の発言は計測外。同じ応答に2つの開始時刻を設けた。
- 実装の転写バッファ、場管理、会話購読、照合制御、合流・延期、Fire を使用した。試験では Cockpit の `trackFire` のうち長期側の呼び順を再現した。索引の代役は候補を0件返し、モデルの代役は `<silent>` を返した。ON のときだけ2件の発言をまとめて1回照合し、`skipped / no-candidates` を記録した。各対で推論入力の一致と両方の正常な無言終了を確認した。
- 16対のウォームアップ後、OFF 先行と ON 先行を交互に80対、各条件80標本。計測には `performance.now()` を使い、会話の鮮度判定用時計だけ固定した。昇順の第40・76標本を p50・p95 とした。実行時の揺れがあるため、差の数値を合否条件にせず、表の小差から実配信での遅延は推定しない。
- 実際の配信・VC、Cockpit の HTTP 経路や自動発話判定、実日記の読み出し、GPU や別プロセスでの照合、外部モデルの応答待ち、音声再生、単独推論との競合時間は表に含まれない。アプリの再起動や実機反映は行っていない。

## 待機・故障・競合の合否

- `match` と `revision` では索引照合または版確認が始まったことを確認し、その Promise を解決しないまま手動発火した。各試験の終了処理まで待機を解かず、最新発言を含む通常入力が1回だけ届き、一節の受領なしで無言終了した。
- `index-failed` と `match-failed` では索引初期化と照合に別々に例外を注入した。診断は順に `index / index-failed`、`discarded / failed`。候補なしとは区別し、どちらでも通常入力が届いて無言終了した。
- `standalone` では一節を含む単独推論の応答を止めてから人の次の発言を追記した。最初の手動要求は保留、2件目は `busy`。単独推論を解放すると、新しい発言を含み一節を重複して含まない通常入力が1回届いた。
- [Wave 4 の結合試験](../../../../../apps/soul/agent/src/mind/fire-memory-input.test.mjs)などを再実行した。一節からの無言検索と結果受領後の沈黙・発話、発話不可時の制限、視覚との合流・競合、割込・キル・NG、場・世代・ロール変更、送信後の失効と再試行を含む。プロバイダー別の既存確認は上記 Wave 4 の記録を参照。

## 再現手順

リポジトリ直下から PowerShell、Node.js v24.19.0。1つ目の試験で6件合格と4行の計測結果、次のコマンドで273件合格。いずれも失敗・省略・取消は0件。計測と既存試験を別々に実行する。

```powershell
Set-Location apps/soul/agent/src/mind
node --test long-term-response-latency.test.mjs
node --test --test-concurrency=1 fire-memory-input.test.mjs fire-visual-intuition.test.mjs fire-orchestrator-recall.test.mjs fire-silence.test.mjs recall-context.test.mjs recall-desk.test.mjs long-term-thinking.test.mjs long-term-conversation.test.mjs fire-orchestrator.test.mjs
```
