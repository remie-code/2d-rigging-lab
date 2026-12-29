# D6 Wave 4 C　既定値、保存値、配信とDiscordの通し確認

[計画](../../orchestration/long-term-intuition-d6.md)・[先行の通し確認](../long-term-intuition-live/wave-6-c.md)。配信とDiscordの未設定・不正な閾値は0.70。既存の有効な値は0.90、0、1を含めて維持し、明示OFFも保つ。設定読込では書き戻さず、別の場を保存しても既存値を維持することを一時ファイルで検証した。

## 変更と検証

製品は `long-term-intuition/settings.mjs` の既定値、`cockpit/ui/settings/long-term-intuition.mjs` の説明、`cockpit/view-logic/long-term-intuition.mjs` の観測件数の表示を変更。設定項目の追加なし。診断は既存の数値のみを使う。照合候補の模擬入力に文位置を付け、場の通し試験と通常応答の遅延試験を8発言へ移行した。

```powershell
Set-Location apps/soul/agent/src
node --test cockpit/cockpit-ui.test.mjs long-term-intuition/settings.test.mjs long-term-intuition/diagnostics.test.mjs cockpit/cockpit-ui-long-term-intuition.test.mjs cockpit/long-term-intuition-settings.test.mjs cockpit/long-term-live.test.mjs cockpit/long-term-venue.test.mjs mind/long-term-response-latency.test.mjs
node cockpit/long-term-venue.browser.mjs
node cockpit/settings-long-term-intuition.browser.mjs
```

- Node 111件合格。両方の場で最初の発生まで観測件数1〜8をSSEで確認。検索中の無言、結果を受け取ってからの発声・沈黙、停止・準備・故障中の通常応答、復帰後の新しい8発言、視覚入力との合流を確認。発声した返答も次の観測に入る。遅延試験の索引は模擬。
- Chromiumは既存のPlaywrightキャッシュを指定。一時ポートの実サーバーで配信・Discordの2件合格。初期表示0.70、7/8で照合なし、8/8で照合、閾値1で見送り、0.925で発生と無言検索、索引故障の表示を確認。模擬HTTPの設定試験も両方の場で1280×800、360×640、320×480の計6条件合格。日記、モデル、音声、Discord接続、GPU状態は合成。実際の設定・日記を変更していない。

## 実機反映と本人確認

確認時に既定の `127.0.0.1:8181/api/state` は接続拒否。他ポートの稼働状況は未確認。既存プロセスの停止、実環境での起動、本人確認は行っていない。

1. 次の通常起動時に [start-cockpit.cmd](../../../../../start-cockpit.cmd) または `apps/soul/agent` の `npm run cockpit` から更新後のコードを読み込む。旧プロセスがあれば開いている場を維持し、通常の終了後に起動する。ブラウザーの再読込だけではサーバーは更新されない。
2. 配信準備とDiscordの各設定でON/OFFと保存値を確認する。未設定時は0.70。記憶が利用可能でDiscordはVC接続後、準備中から稼働中またはCPU代替への遷移を確認する。
3. 本人が参加する場では、120秒未満に8発言が揃ってから照合が始まること、見送り理由と故障の違い、発生後の一節受領・検索・発声の有無をログで区別する。実際の関連性、繰り返しの感じ方、会話の待ちは本人との試用で確認する。
