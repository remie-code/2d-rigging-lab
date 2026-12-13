# Wave 3H 独立レビュー

2026-12-13 第1巡　**合格**

## 設計適合

[合意](../../../architecture/cockpit-settings-redesign.md)と[計画の3H](../../orchestration/cockpit-settings-redesign-wave-plan.md)に照らし、`apps/soul/README.md` の6タブの操作手順、失敗の調査、再試行の案内を確認した。UI モジュールは `http/cockpit-assets.mjs` がリクエストごとに読み出し、キャッシュを無効にして配信するため、今回の画面更新を再読み込みで反映する説明も妥当。

## テスト適合と結果

- 新規の `apps/soul/agent/src/cockpit/settings-retry.browser.mjs` を Chromium で独立再実行し成功。HTTP 400 後も接続ボタンのフォーカスを保持し、詳細の強調行から日時・操作名・HTTP 状態だけを模擬クリップボードにコピーした。戻った時点で元の URL が残り、修正した URL で接続できた。
- 次の HTTP 503 は通知の自然消滅を待ち、「エラーのみ」で通常発話を除外し、2件目の詳細を開けた。絞り込み解除後の発話と追従表示も確認。作業場所とログを `tmp/cockpit-settings-wave-3h-retry/` に隔離し、同所の 1280-details.png、1280-retry.png、1280-expired.png を目視確認した。
- 実装担当が成功を報告したブラウザー試験6本のうち、残り5本は試験内容を照合した。preparation は配信・窓・Discord、role はロール作成と制限、operation は運転と記憶、details と log は既存診断や追従・閲覧位置を検証する。
- `tmp/3h-soul-01/final.log` は2,783件中2,777件成功、ハードリンク作成時の EPERM が3件、省略が3件。該当試験名と再実行結果を照合した。記録処理は hardlink.log で13件、音声モデルは models.log で19件、通知は browser.log で1件が全件成功。再実行分には重複があり、合計には加算しない。

## 裁量判断と残課題

再試行は1280×800の模擬 App で検証し、狭幅の配置は3Gで扱う。実サービスの接続や実クリップボードの書き込みは検証対象外。3H の要修正事項はなし。
