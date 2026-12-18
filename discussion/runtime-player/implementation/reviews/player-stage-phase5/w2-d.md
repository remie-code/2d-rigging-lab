# Wave 2 D　小窓の待受・映像出力・Stage連携

**独立レビュー合格（3回目）。** [画面と窓の基準](../../../screens/player-stage-phase5/ui-basis.md)・[移行表](../../../screens/player-stage-phase5/migration.md)・[前回の残件](w1-d.md)と照合した。パスは `apps/runtime-player/src` 基準。

## 実装とレビュー

- `control/integration/{index.ts,main-strips.tsx,main-strips.css,revision-status.ts}` で、相方のCockpit待受の開始・停止・再試行、一時ポート、両役のSpout2とBrowser Sourceの状態・個別再試行を提供。初回レビューで、通知が先着しても初期取得中のまま操作できない経路を修正した。購読を先に開始し、古い初期取得・操作応答・解除済み購読からの更新を破棄する。
- 一方の出力異常、3DのBrowser透過、遷移中には両系統を併記。読込失敗と反映後の未保存を区別する。2回目の指摘を受け、異常時のボタン内で出力名と状態を2行に分け、理由はキーボードからも確認可能にした。
- `main/` 配下の `controllers/autonomous/channel-bridge-handlers.ts`、`broadcast-source/browser-source-bridge-handlers.ts`、`outputs/output-bridge-handlers.ts` で、認証URLを取得・操作結果・通知から除いた小窓向けの状態と設定窓向けの詳細を分けた。出力エラー・操作拒否にもURLを含めない。`control/integration/masked-url.tsx` を旧 `control/{channel-page,browser-source-output-panel,outputs/output-panel}.tsx` でも使い、一時URLを含め初期マスクして明示表示とコピーを維持する。
- `main/stage-view-bridge-handlers.ts` と `main/stage-png-capture/stage-png-capture-bridge-handlers.ts` はAの共通権限検査と二窓通知に接続。Stageの描画報告・撮影応答は生存中の現在のStageのメインフレームに限定した。PNG撮影の同時要求は一度だけ受け付ける。

## 再現と結果

GnomeとReview-Sylphがそれぞれ `apps/runtime-player` から `../../node_modules/.bin/vitest.cmd run -c vitest.config.ts` に以下の `src` 配下のテストを指定し、最終候補で **12ファイル104件通過**。同所の `../../node_modules/.bin/tsc.cmd --noEmit -p tsconfig.json --pretty false` も通過した。

- `main/stage/{stage-channel,stage-output}.test.ts`、`main/controllers/autonomous/channel-bridge-handlers.test.ts`、`main/stage-view-bridge-handlers.test.ts`、`main/stage-png-capture/stage-png-capture-bridge-handlers.test.ts`、`main/outputs/output-bridge-handlers.test.ts`、`main/broadcast-source/browser-source-bridge-handlers.test.ts`
- `control/{channel-page,control-window-app.channel,stage-page.browser-source,outputs/output-panel,integration/main-strips}.test.ts`

Eの隔離描画13場面から、通常の両役と一時ポート、片方失敗、両方読込失敗、Spout2稼働中の3D透過を画像で確認。E計測では2列の表示幅216pxが232px以内、一時ポート行408pxが408px以内に収まった。

## 残件

旧設定操作の両窓許可はWave 2まで。Wave 3で設定窓専用に絞り、Aの統合テストも追従する。PNG重複試験は同一窓からの要求で、両窓の排他は共通フラグを静的に確認した。Dの判定には実ソケット・通常環境・表示倍率ごとの計測を含めていない。
