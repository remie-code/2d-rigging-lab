# Wave 1B 独立レビュー 第1巡

2026-12-13　**合格**。 [計画](../../orchestration/cockpit-settings-redesign-wave-plan.md) の 1B と [合意](../../../architecture/cockpit-settings-redesign.md) の通知・調査要件に対し、単体の契約と試験に要修正点なし。

## 照合

対象は `apps/soul/agent/` 以下の新規3ファイル。既存試験の削除や緩和はこの差分に含まれない。

- `src/cockpit/ui/settings/notifications.mjs` は App 単位で履歴を保持。購読解除や表示の破棄で記録を失わない。同時刻でも別 ID、表示は1件、連続する同じ操作・原因は回数表示。操作中は対象を変えず、保留表示は最新1件に絞る。全件が履歴に残る。6秒の表示時間と42pxの専用枠は実装裁量。
- 操作・原因は許可リスト、HTTP・時刻・試行・待ち時間は数値を検査。コピー対象は発行済みの凍結レコードのみ。不明な原因を推測せず、入力本文・応答原文・設定を記録しない。
- `src/cockpit/view-logic/ghost.mjs` の取得失敗5種と一致。同一オブジェクトの再報告は同じ記録を返し、通知は出さない。別オブジェクトは独立。コメント却下などは従来経路。2F では記録を返した場合に `ui/rows.mjs` の既存ゴースト行追加を通さないこと。別の POST と SSE を同一視する共通 ID はない。

## 独立再実行

- Chrome 実行ファイルを `COCKPIT_TEST_BROWSER` に指定し、agent 直下基準で `node --test scripts/cockpit-settings-notifications.test.mjs scripts/cockpit-settings-notifications-browser.test.mjs`。5件成功、スキップ0。模擬時計で自動消去、ホバーとフォーカスの独立停止、購読解除、反復・同時失敗、選択 ID の維持・解除、秘匿、診断の振り分けを確認。隔離ブラウザの幅320pxで入力フォーカス・選択範囲・打鍵・再試行ボタン位置・Enter による該当 ID 通知・再マウント・手動消去を確認。
- 1A の `src/cockpit/cockpit-static-assets.test.mjs` を `--test-name-pattern="ui/ と ui/settings/"` で実行。ローカル模擬サーバーで通知を含む配信1件成功。実サービス・実設定・実記憶・既存ログは使用せず。

## 残りの確認

1B の詳細・復帰は `showDetails(id)` と `returnFromDetails()` による選択状態まで。該当ログ行の強調と追従停止、エラー絞り込み、実際のコピー、入力欄への復帰・再試行、実画面の操作との重なりは2Fで接続し3Hで通す。起動中は履歴を全件保持し、追加ごとに配列を複製するため、長時間の高頻度失敗時の負荷は未計測。
