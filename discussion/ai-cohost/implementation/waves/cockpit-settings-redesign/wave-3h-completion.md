# Wave 3H　通知と機能の横断確認

[合意](../../../architecture/cockpit-settings-redesign.md)・[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md)・[独立レビュー](../../reviews/cockpit-settings-redesign/wave-3h-review.md)。第1巡で合格。製品コードの追加修正なし。

## 操作と反映

[Soul の操作手順](../../../../../apps/soul/README.md) を6タブに更新。通常の Cockpit はブラウザーの再読み込みで反映できる。起動時に startup/run-cockpit.mjs が渡したパスから http/cockpit-assets.mjs が HTML とモジュールを要求ごとに読み込み、no-store で返す。調査中のエラー履歴は再読み込みで消えるので、必要な詳細は先にコピーする。

## 試験

- apps/soul/agent/src/cockpit で Playwright のブラウザー保管先を指定し、settings- に details、log、preparation、role、operation、retry を続けた各 .browser.mjs を Node で実行。6本成功。配信・Discord・窓・ロール・性格の未保存・運転・記憶・取得診断・最新追従を既存5本で確認。
- 新規 settings-retry.browser.mjs は1280×800の模擬 App で接続失敗、通知、該当行の強調と安全なコピー、入力とフォーカスの復帰、修正後の接続成功、通知の自然消滅後の再検索と絞り込み解除を確認。独立再実行も成功。画像3枚は tmp/cockpit-settings-wave-3h-retry/。実サービス、現用設定・記憶、実クリップボードは使用していない。
- tmp/3h-soul-01/apps/soul/agent の隔離コピーで `node --test --test-concurrency=4` を実行。2,783件中2,777件成功、ハードリンク権限による失敗3件と省略3件。権限付きの音声試験13件、モデル配置後の試験19件、Chrome 指定の通知試験1件が成功し、重複を除いて2,783件すべての成功を確認。単一実行での全件成功は未確認。ログは tmp/3h-soul-01/ の final.log、hardlink.log、models.log、browser.log。
