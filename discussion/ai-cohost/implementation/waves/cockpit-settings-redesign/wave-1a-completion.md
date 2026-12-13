# Wave 1A　設定シェルと共通 UI

[合意](../../../architecture/cockpit-settings-redesign.md)・[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md)・[独立レビュー](../../reviews/cockpit-settings-redesign/wave-1a-review.md)

実装と修正の2巡で独立レビュー合格。ブラウザ試験の作業場所と Chromium ログも `tmp/cockpit-settings-wave-1a/` に移し、再実行前後でルートの `debug.log` のハッシュが変わらないことを確認した。

## 変更と引き継ぎ

以下は `apps/soul/agent/src/cockpit/` 基準。ダイアログの入口は `ui/settings-drawer.mjs` の `CockpitSettingsModal`。6タブはマウントを維持して切り替える。シェルがフォーカス、性格編集の未保存確認、タブ移動を管理する。

| 担当 | 所有ファイルと契約 |
| --- | --- |
| 2C | `ui/settings/stream.mjs` と `discord.mjs`、共用の `preparation.mjs`。両タブに同じ `preparation` が渡る。窓・音声・画像設定も担当 |
| 2D | `ui/settings/role.mjs` と性格編集部品。性格編集の状態と戻る操作はシェルから渡す。親との契約変更は2Fと調整 |
| 2E | `ui/settings/operation.mjs` と `memory.mjs`。運転は `driveSlot` を利用。共有する操作パネルにも注意 |
| 2F | `ui/settings/log.mjs` と `logSlot`、app・シェル・共通接続。シェルに `notifications` と `notificationSlot` を渡す。前者は各タブに配り、後者はタブの直下に常設。詳細遷移や戻る操作もここで配線する |

`ui/styles.mjs` が `ui/settings/styles.mjs` の共通 CSS を読み込む。`.drawer-row` の直下にラベルと欄を置き、補足に `.drawer-note`、主要操作に `.btn-primary` を使う。チェックボックスはスイッチ表示。`ui/settings/select.mjs` の `SettingsSelect` に id、options（value、label）、value、onChange、disabled を渡す。全文確認の対象は非秘匿の選択肢に限る。`shared.mjs` は DrawerStatus と通信ヘルパを提供する。追加スタイルやテストはタブごとに分け、共通ファイル変更は2Fに集約する。

既存の配信経路で `ui/settings/` 配下のモジュールも配信される。`cockpit-static-assets.test.mjs` で通知を含む11ファイルの HTTP 200、MIME 型、実バイトの一致を確認。追加モジュールの検証は2Fが取りまとめる。

## 試験

- `cockpit-ui*.test.mjs` の担当試験152件、`../../scripts/cockpit-stream.test.mjs` の配信開始結線1件、`settings-select.test.mjs` 2件、静的配信10件が成功。分割後の検証には `cockpit-settings-source.mjs` を追加。シェルの型検査と差分の空白検査も成功。
- リポジトリ直下で `node apps/soul/agent/src/cockpit/settings-layout.browser.mjs` を実行。Playwright の Chromium を使用。1280×800、360×640、320×480 で6タブの位置、横幅、長い候補、フォーカス循環と復帰、折りたたみ、未保存確認を検証。320×480 には1Bの通知欄も配置。画像は `tmp/cockpit-settings-wave-1a/` に出力。
- 初回レビューで候補選択時に Escape が設定まで閉じることを確認。開いた選択欄に操作を委ねるよう修正し、選択値を維持して候補のみ閉じる回帰試験と独立再確認が成功。

未保存状態は模擬値。実サービス、現用の設定、実記憶は使っていない。Chromium 以外は未確認。`base-select` のない環境では展開時の候補表示がブラウザ標準に依存する。タブ別の再設計と通知の実配線は Wave 2 で行う。
