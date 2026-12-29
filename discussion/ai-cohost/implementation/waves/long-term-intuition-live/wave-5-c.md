# Wave 5 C　操縦席の長期的直観

[計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [共通仕様](wave-1-c.md) ｜ [場の接続](wave-4-c.md) ｜ [設定保存](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs) ｜ [設定と稼働状態](../../../../../apps/soul/agent/src/cockpit/long-term-intuition-control.mjs) ｜ [サーバー](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)

## 設定と通知

- `GET /api/long-term-intuition` と `POST /api/long-term-intuition` の応答は、全体の状態にも含める下表の3項目。POST では `venue` に `stream` または `discord` を指定し、`enabled` と `threshold` の一方または両方を渡す。未指定の項目と他方の場を保持する。
- 初回は場ごとに ON、閾値0.90。閾値は0〜1の有限数で0.925も保存する。保存先のキーは `streamLongTermIntuition` と `discordLongTermIntuition`。復元時は項目ごとに不正値を既定に戻す。保存時は既存 JSON にマージし、一時ファイルを書いた後に置き換える。壊れた JSON は上書きしない。
- 不正な入力は400、保存口なしは503、保存失敗は500。失敗時は設定・購読・版番号を維持する。保存成功後に同じ場の設定を再評価して購読を更新し、自動照合 OFF 中も通常検索を利用できる。

| 応答項目 | 意味 |
|---|---|
| `longTermIntuition` | 配信と Discord それぞれの `{ enabled, threshold }`。 |
| `longTermIntuitionStatus` | 場ごとの `state` と必要に応じて `reason`、`device`、`atMs`。 |
| `longTermIntuitionRevision` | 保存と稼働状態の変更をまとめて順序づける。POST 応答と SSE が前後しても古い状態を判別できる。 |

索引が揃うまでは `preparing`、使用可能なら `ready`、CPU 代替なら `degraded`、起動・索引の故障は `failed`。後続の一般的な索引エラーで先行する起動失敗の理由を消さない。`stopped` は設定 OFF、記憶利用不可、キル中、閉場を区別する。キル中の場は購読とは別に覚え、閾値変更後も `killed` とし、キルのまま閉じれば `venue-closed` に切り替える。

専用 SSE `longTermIntuition` は[診断の許可リスト](../../../../../apps/soul/agent/src/long-term-intuition/diagnostics.mjs)を通したイベントだけを送る。観測・候補・見送り・発生・保留・受領・破棄・検索・発声を区別し、会話、日記、検索依頼、エラー本文を載せない。これらの通知ごとに全状態を送り直さず、設定や稼働状態が変わる時に `state` を更新する。受信が滞った接続では観測・候補・見送りの送信を省く。

## サーバーの検証

[設定と SSE の試験](../../../../../apps/soul/agent/src/cockpit/long-term-intuition-settings.test.mjs)7件、[場の接続試験](../../../../../apps/soul/agent/src/cockpit/long-term-venue.test.mjs)16件を含む453件合格。テスト用の一時設定とローカル HTTP で境界、再読込、保存失敗、途中変更、キルと閉場、縮退からの回復、専用 SSE と全体通知の区別を確認。本番設定・稼働中の配信・実機 GPU は使用していない。リポジトリ直下での再現手順を示す。

```powershell
node --test --test-concurrency=2 `
  apps/soul/agent/src/cockpit/long-term-venue.test.mjs `
  apps/soul/agent/src/long-term-intuition/settings.test.mjs `
  apps/soul/agent/src/cockpit/visual-intuition-settings.test.mjs `
  apps/soul/agent/src/cockpit/visual-thinking.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server-discord-b.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs `
  apps/soul/agent/scripts/cockpit-venue-memory.test.mjs `
  apps/soul/agent/scripts/cockpit-stream.test.mjs `
  apps/soul/agent/src/mind/recall-photos.test.mjs `
  apps/soul/agent/src/cockpit/long-term-intuition-settings.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-settings-store.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-settings-store-discord-d.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-settings-store-discord-g.test.mjs
```

## 操作画面と検証

配信と Discord の[設定欄](../../../../../apps/soul/agent/src/cockpit/ui/settings/long-term-intuition.mjs)に ON/OFF、閾値、保存状況、稼働状態を表示する。保存失敗や稼働通知が来ても編集中の値を保ち、遅れて届いた保存応答で新しい故障表示を巻き戻さない。Discord の `venue-closed` は状態欄と[診断ログ](../../../../../apps/soul/agent/src/cockpit/view-logic/long-term-intuition.mjs)の両方で「停止（場が閉じているか VC 未接続）」と表示する。

UI・表示ロジックの試験は348件すべて合格。[ブラウザー試験](../../../../../apps/soul/agent/src/cockpit/settings-long-term-intuition.browser.mjs)は配信・Discord と1280×800、360×640、320×480の6条件で合格した。開場中の VC 未接続、閾値の境界、CPU 代替、故障、長文時の配置、会話欄に診断が混ざらないこと、エラー詳細のコピーに本文が含まれないことを確認した。

```powershell
node --test "apps/soul/agent/src/cockpit/cockpit-ui*.test.mjs" "apps/soul/agent/src/cockpit/view-logic/*.test.mjs"
node apps/soul/agent/src/cockpit/settings-long-term-intuition.browser.mjs
```

サンドボックス内で Chromium のパスを検出できず、権限審査を経て既存のブラウザーを `--disable-gpu` で起動した。通信を横取りし、合成 SSE と模擬クリップボードを使用。本番環境、実機 GPU、設定ファイルは使用していない。UI 担当は `tmp/cockpit-long-term-intuition/` の画像33枚のうち `discord-320-disconnected.png`、`stream-320-failure.png`、`discord-320-detail.png` などを目視確認した。
