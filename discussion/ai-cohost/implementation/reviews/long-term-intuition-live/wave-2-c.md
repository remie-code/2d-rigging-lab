# Wave 2 C　場別設定、診断と合成入力の独立レビュー

2026-12-28。ループ 2 / 2、**合格**。[計画](../../orchestration/long-term-intuition-live-wave-plan.md)と[共通仕様](../../waves/long-term-intuition-live/wave-1-c.md)に照らし、[担当記録](../../waves/long-term-intuition-live/wave-2-c.md)と対象6ファイルを確認した。

1. 初回は13件合格。ただし合成入力の経験・版・断片の ID は3つとも [A の日記索引](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)の `isCurrent` の書式検査で拒否されるため差し戻した。
2. 修正後は異なる架空の小文字16進64桁を使用。3値の形式と相互の違いを検査する試験が追加され、独立再実行で14件合格、失敗・スキップ各0件。担当記録の相対リンク8件すべて到達。

## 根拠と再現

- 配信と Discord は個別に初回 ON、明示 OFF を保持。0.6 は発生スコアの比較開始値。現ロールの記憶利用可否が真と確認できなければ自動照合を止める。通常検索や発声の許可には使わない。
- A の別プロセスからの状態通知と診断の許可項目を照合。GPU 稼働、CPU 代替の縮退、停止、故障、入力不足、照合後の見送りを区別する。本文・自由記述 ID・パス・例外・入れ子は除外し、アクセサーを実行しない。
- 両方の場で合成発言を転写の正本と [B の購読処理](../../../../../apps/soul/agent/src/mind/long-term-conversation.mjs)に通し、同時刻の連番順と VC 参加者の場内識別を確認。発生の原文と参照 ID は診断へ引き継がない。

リポジトリ直下から PowerShell で実行した。

```powershell
Set-Location apps/soul/agent/src/long-term-intuition
node --test settings.test.mjs diagnostics.test.mjs fixtures.test.mjs
```

実在の索引との一致、GPU・CPU の実動作、ローカル再生資料の集計は今回の独立試験に含めていない。現ロールの担当・置き場と場の世代を使った停止・失効は Wave 4、設定保存と診断表示は Wave 5 で確認する。
