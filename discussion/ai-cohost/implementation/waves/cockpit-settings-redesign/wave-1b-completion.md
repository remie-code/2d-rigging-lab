# Wave 1B 通知とエラー記録

2026-12-13 第1巡で[独立レビュー合格](../../reviews/cockpit-settings-redesign/wave-1b-review.md)。[合意](../../../architecture/cockpit-settings-redesign.md) と [計画](../../orchestration/cockpit-settings-redesign-wave-plan.md) の共通部品までを完了。

## 変更と検証

`apps/soul/agent/` 以下の新規3件。配信登録は1Aへ連絡済み。専用スタイルは部品に同梱した。

- `src/cockpit/ui/settings/notifications.mjs`
- `scripts/cockpit-settings-notifications.test.mjs`
- `scripts/cockpit-settings-notifications-browser.test.mjs`

agent 直下で `COCKPIT_TEST_BROWSER` にブラウザのパスを指定し、`node --test scripts/cockpit-settings-notifications.test.mjs scripts/cockpit-settings-notifications-browser.test.mjs`。実装担当の Edge、独立レビューの Chrome とも単体4件・ブラウザ1件成功。レビューで静的配信の対象試験1件も成功。模擬時計と隔離環境で、消去・停止・重複抑制、同時失敗、秘匿、診断振り分け、選択、幅320pxで入力・選択範囲・再試行位置の維持、再マウントを確認した。

## 2C–E の報告

App から受ける `notifications.report({ operation, code, status })` を失敗ごとに一度だけ呼ぶ。戻り値は凍結された `{ id, atMs, operation, label, cause }`。操作には `notificationOperations` のキーを選ぶ。例として2Cは `chatConnect`、`visionTarget`、`discordJoin`、2Dは `roleEdit`、`instructionSave`、2Eは `fireVision`、`memoryRecord`。親で既に報告する処理を子で再報告しない。

既知の原因コードと HTTP ステータスのみ渡す。自由記述、入力、設定、応答全体は渡さない。未知の原因は「原因の情報なし」。原因を推測しない。オプションの `silent: true` は記録のみ、`atMs` は取得済みの発生時刻。入力の不正や操作不可の理由、常設状態は各タブで示す。

## 2F の接続

1. App に `const [notifications] = useState(() => createSettingsNotifications())` を置き、設定を閉じても保持する。シェルの通知枠に `SettingsNotifications` を置き、`notifications` と `onDetails(id)` を渡す。常時42pxを確保。6秒で消去し、ホバー・フォーカスで停止。手動消去は `dismiss()`。反復は回数をまとめ、操作中の次の表示は最新1件に絞る。
2. `useSettingsNotifications(notifications)` または `getSnapshot()` と `subscribe(listener)` で `{ records, toast, selectedId }` を購読。購読の戻り値は解除関数。履歴は古い順で、同時刻の記録も ID で区別する。ログの絞り込み・追従停止・強調・展開に利用。コピーは履歴の該当オブジェクトそのものを `notificationCopyText(record)` に渡す。複製や toast では空文字になる。
3. 通知部品が `showDetails(id)` で選択後に `onDetails(id)` を呼ぶ。シェルで元のタブと入力位置を別途保持し、戻るときは `returnFromDetails()` で解除して入力とフォーカスを復元する。未保存の編集を破棄しない。
4. SSE の `chatDiagnostic` は一か所で `notifications.reportChatDiagnostic(d)` に渡す。取得失敗5種は発行済みレコードを返すので旧ゴースト行は追加しない。試行回数と待ち時間を残し、トーストは出さない。戻り値が null なら従来経路。同一オブジェクトの再報告だけを重複と扱う。POST と SSE に共通 ID はなく、時刻による照合はしない。snapshot や chatStatus の再描画から報告しない。

App・シェル・既存ログとの実配線は2F、失敗から入力復帰・再試行と実画面での検証は2F・3G・3Hに残る。起動中はメモリに全件保持し、再読み込みで消える。高頻度の失敗が長時間続く場合の配列複製負荷は未計測。
