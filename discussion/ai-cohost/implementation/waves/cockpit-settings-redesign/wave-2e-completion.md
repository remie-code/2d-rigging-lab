# Wave 2E　運転と記憶

[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md)・[合意](../../../architecture/cockpit-settings-redesign.md)・[独立レビュー](../../reviews/cockpit-settings-redesign/wave-2e-review.md)。実装と修正の2巡で合格。

## 変更と引き継ぎ

`apps/soul/agent/src/cockpit/` 以下の5ファイルを担当した。

- `ui/settings/operation.mjs`、`ui/control-bar.mjs` で自発・かぶりのスイッチと手動2操作を整理した。2Fが driveSlot の DrivePanel に notifications を渡す。失敗操作は selfFire、bargeIn、fire、fireVision で報告する。共有する Discord 右パネルは従来の挙動を保つ。
- `ui/settings/memory.mjs` で対象ロール、長い保存先、最終記録、閉場時の案内と今日の記録を表示。記録失敗は memoryRecord で報告する。現行 API では HTTP 200 でも書き出し省略と内部失敗を区別できず、時刻不変なら「新しい記録は確認できませんでした」と表示する。
- `cockpit-ui-settings.test.mjs` の記憶試験と `settings-operation.browser.mjs` を担当した。新しい配信モジュールはない。

## 検証

上記ディレクトリで `node --test cockpit-ui-settings.test.mjs cockpit-ui.test.mjs cockpit-ui-glance.test.mjs cockpit-ui-discord-k.test.mjs` が113/113成功。差分の空白検査も成功。

リポジトリ直下で Playwright のブラウザ保管先を指定し `node apps/soul/agent/src/cockpit/settings-operation.browser.mjs` を実行。1280×800、360×640、320×480で通常、長い保存先、失敗、再試行、スイッチ復元、処理中・VC 外の制限、通知の重複と秘匿を確認。第2巡で遅延応答中の二重送信防止、キーボードのフォーカス維持と移動への非干渉、既知の拒否理由も確認した。画像15枚は `tmp/cockpit-settings-wave-2e/` に出力した。

隔離 Chromium と模擬データによる検証。実サービス、現用設定・記憶、他ブラウザは未確認。全タブの位置比較、ログ詳細からの復帰は Wave 3 に引き継ぐ。
