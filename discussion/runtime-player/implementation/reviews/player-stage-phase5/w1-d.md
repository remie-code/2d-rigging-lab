# Wave 1 D　相方の自動待受とStageへの反転接続

**独立レビュー合格（2回目）。** [Wave 0 の対応表](w0-d.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[計画](../../orchestration/player-stage-phase5-plan.md)に沿って、Gnomeの実装を別のReview-Sylphが照合し、修正後に再試験した。以下は `apps/runtime-player/src` 基準。

## 実装と判定

- `main/stage/stage-channel.ts`、`main/controllers/autonomous/channel-bridge-handlers.ts` で相方のStage生成時だけ一度開始する。窓の再表示や姿の変更に連動させない。停止後は手動で再開でき、次回起動用の設定は変えない。Cockpit起動や配信開始は行わない。
- `main/controllers/autonomous/control-channel/{channel-auto-open,channel-config-store,channel-server}.ts` でスロット別の `channel/auto-open.json` に `{version: 1, enabled: boolean}` を保存。未作成ならON。既存の認証情報・優先ポートを維持するため別ファイルとした。破損時は上書きや自動開放をせず、修復後に手動再試行できる。優先ポート競合での一時ポートと、待受自体の失敗を区別する。
- `preload/channel-bridge-{contract,channels}.ts` で起動設定、処理中、操作エラー、保存エラー、一時ポートを接続状態と分けて通知。Aの送信元検査を使い、取得・開閉は両窓、設定変更は設定窓に限定。接続別に上書きを解放し、最後の切断後に待受に戻る。直近20件と残TTLを維持する。
- `main/stage/stage-output.ts` からCの反転方向をStage Motionへ渡し、未指定時の2Dの向きと奥行き履歴を保つ。

## 初回レビューでの修正

1. OFF・読込不能時も初回のポート選定が走る経路を除去。認証情報の作成を開放処理まで遅らせ、初回書込中の終了では完了を待って遅い開放を取り消す。Aの終了処理から同じ解放処理を待てる。
2. 終了中の新規接続を拒否。応答しない接続が終了を妨げないよう、正常切断の猶予を1秒とし、残った自分のソケットを破棄する。
3. 反転前にプロファイル読込を待っていた標本を失効させた。手動リセットを挟まず、新旧どちらが先に完了しても古い標本が反映されないことを再現した。

## 試験と残件

`apps/runtime-player` で `../../node_modules/.bin/vitest.cmd run -c vitest.config.ts` に下記の対象を指定。Gnomeの6ファイル54件に加え、独立レビューでは関連2ファイルを含む計8ファイル72件が通過。ルートの `node_modules/.bin/tsc.cmd --noEmit -p apps/runtime-player/tsconfig.json --pretty false` も通過した。

- `main/stage/{stage-channel,stage-output}.test.ts`、`main/controllers/autonomous/{channel-bridge-handlers,control-channel/channel-config-store}.test.ts`、`control/{channel-page,control-window-app.channel}.test.ts`
- 独立再試験の追加対象は `main/controllers/autonomous/control-channel/channel-websocket-connection.test.ts` と `main/stage-motion/stage-motion-runtime.test.ts`。

隔離データと模擬接続での検証。実ソケット、通常環境、全体試験はDの判定外。今回の二窓同期はmain側まで。Wave 2で小窓への取得・操作結果・通知から認証付きURLを除き、遅着した取得や操作結果で表示が戻らないことを検証する。
