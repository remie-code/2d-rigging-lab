# Wave 2F　ログと通知の接続

2026-12-13　[合意](../../../architecture/cockpit-settings-redesign.md)・[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md)・[独立レビュー](../../reviews/cockpit-settings-redesign/wave-2f-review.md)。第2巡で合格。手動でログ詳細を閉じたときにフォーカスが画面外へ移る問題を修正し、所要時間の列も右に揃えた。

## 変更と契約

以下は `apps/soul/agent/src/cockpit/` 基準。

- `ui/app.mjs` が通知を保持し、設定タブと DrivePanel に渡す。設定内の POST は各担当、メインの開始・参加は App が報告。取得失敗の SSE は通知履歴に一度だけ記録し、既存の診断行との重複を避ける。
- `ui/settings-drawer.mjs` と `view-logic/conversation-instruction.mjs` で性格指示の失敗を報告。通知からログへ移るときは編集を維持し、戻るときに選択範囲とフォーカスを復元する。`ui/settings/notifications.mjs` に自発・かぶり等の操作名と既知の拒否理由を追加した。
- `ui/settings/log.mjs` と `ui/feed.mjs` が詳細への移動、強調、絞り込み、コピーと追従を担当。`ui/rows.mjs` で判定失敗などの従来行も分類する。旧行の本文は表示を維持し、コピーは時刻、固定ラベル、識別できた HTTP 状態等に限定。通知履歴は起動中のみで再読み込みすると消える。

## 検証

- 上記基準ディレクトリで `node --test cockpit-static-assets.test.mjs cockpit-ui*.test.mjs settings-details.test.mjs ../../scripts/cockpit-settings-notifications.test.mjs ../../scripts/cockpit-stream.test.mjs` が212件成功。静的配信と詳細の試験を更新・追加。ログの関連回帰108件も成功（重複あり）。App とシェルの型検査成功。
- 同ディレクトリの `settings-log.browser.mjs` と `settings-details.browser.mjs` をリポジトリ直下から Node で実行。Chromium 1280×800、360×640、320×480。通常・長文・失敗、画像の遅延読み込み、手動位置と追従の復元、HTTP 401・429 のコピー、性格の未保存入力と選択範囲、模擬 App の SSE と配信開始 HTTP 409 を確認。第2巡では Enter で詳細を閉じた後の Escape を回帰試験に追加し、独立レビューでも実シェルで3幅確認した。
- 画像は `tmp/cockpit-settings-wave-2f-log/` と `tmp/cockpit-settings-wave-2f-details/`。模擬環境のみで現用設定、記憶、実サービスを使用していない。Chromium 以外と長時間の高頻度失敗は未確認。全タブの横断確認は Wave 3 に引き継ぐ。
