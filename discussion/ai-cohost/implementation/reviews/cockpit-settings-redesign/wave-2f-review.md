# Wave 2F 独立レビュー

2026-12-13 第2巡　**合格**

第1巡と同じ模擬 App で再試験した。1280×800、360×640、320×480 のすべてで「戻る」を Enter で押した直後に「エラーのみ」にフォーカスが移り、Escape で設定が閉じた。通知からの本文・選択範囲・フォーカス復元も引き続き成功。`settings-log.browser.mjs` にキーボード操作と閲覧位置の回帰試験が入り、1280px の画像で所要時間の右揃えも確認した。第1巡の指摘は解消済み。

## 第1巡　要修正

## 手動で詳細を閉じるとダイアログからフォーカスが外れる

模擬 App に chatDiagnostic の network を1件送り、設定 → ログ → チャット取得と開く。「戻る」にフォーカスして Enter を押すと、1280×800、360×640、320×480 の全幅で document.activeElement が BODY になり、続けて Escape を押しても設定が閉じなかった。

`ui/feed.mjs` の leave() は手動展開時に setExpanded(null) だけを実行し、フォーカス中の「戻る」が消える。`ui/settings-drawer.mjs` がダイアログに登録した keydown ハンドラに次のキーが届かない。手動で戻る際は「エラーのみ」など表示が続く操作にフォーカスを戻し、閲覧位置を維持すること。模擬 App で Enter → フォーカス確認 → Escape で閉じる試験を追加して再確認する。

## 確認した範囲

- [合意](../../../architecture/cockpit-settings-redesign.md)、[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md)、1A・1B 完了記録、見本と2Fの実描画を照合。任意の改善として、広幅では所要時間の値が見出しより左に寄るため、ログ内の .lat に justify-content: end を推奨する。
- 通知からの復帰は3幅で未保存の本文、選択範囲、フォーカスを保持。通知履歴のコピーは発行済みレコードに限定し、既存診断は固定ラベル・安全な原因のみを使う。取得失敗の二重登録回避、判定エラーの絞り込み、最新追従と手動位置の復元、画像列の試験と関連差分を確認した。
- 独立実行は settings-details、cockpit-static-assets、cockpit-ui-speak-now、cockpit-ui-comment、cockpit-settings-notifications の計31件が成功。Chromium は settings-details.browser.mjs の模擬環境をメモリ上で拡張し、作業場所とログを tmp/cockpit-settings-wave-2f-review/ に隔離した。外部サービス、現用設定、実記憶は使用していない。
