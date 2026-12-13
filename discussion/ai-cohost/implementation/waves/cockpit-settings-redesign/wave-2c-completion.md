# Wave 2C 配信と Discord の準備

2026-12-13 第2巡で[独立レビュー合格](../../reviews/cockpit-settings-redesign/wave-2c-review.md)。[合意](../../../architecture/cockpit-settings-redesign.md) と [計画](../../orchestration/cockpit-settings-redesign-wave-plan.md) に沿って準備の2タブを更新した。

## 変更と引き継ぎ

以下は `apps/soul/agent/src/cockpit/` 基準。

- `ui/settings/stream.mjs`・`discord.mjs`・`preparation.mjs` に接続と参加、窓、音声、詳細と開始操作を配置。共通の準備用スタイルは preparation に同梱。配信の窓と出力先の適用、Discord の選択時保存、サーバー変更時の VC 解除を維持。適用待ちに選び直した値は、先に送った値の保存後も残す。
- `ui/vision-history-settings.mjs`・`ui/window-audio-settings.mjs` と `view-logic/status.mjs` を更新。画像の枚数と間隔は明示保存。右パネルで通知関数がない場合も保存失敗と未保存を表示して再試行できる。
- タブ内の開始と参加、準備操作の失敗は各操作元から通知する。メイン画面の開始・参加は2F。処理待ち中は再送を抑え、フォーカスを保持するため操作ボタンに aria-disabled を利用。自分で移動した先からは戻さない。

## 試験

`cockpit-ui-settings.test.mjs` と `cockpit-ui-discord-g.test.mjs` の担当箇所を更新。実装担当の既存試験59件と @ts-check 対象の型検査が成功。依存全体へ checkJs を強制すると既存の配布版 Preact に型エラーがある。

リポジトリ直下で `node apps/soul/agent/src/cockpit/settings-preparation.browser.mjs`。1280×800、360×640、320×480 の通常・長文・失敗・詳細の画像21枚は `tmp/cockpit-settings-wave-2c/`。第1巡で既存の settings-layout.browser.mjs も3寸法で成功。第2巡では右パネルの保存失敗、適用中の選び直し、遅延409での二重送信とフォーカス喪失を修正し、独立レビューでも3寸法で再検証した。

Chromium の作業場所とログを tmp に隔離し、模擬通信を利用。実サービス・現用設定・実記憶、他ブラウザは未確認。App 経由のログ復帰と全タブ横断の確認は2F・Wave 3に引き継ぐ。
