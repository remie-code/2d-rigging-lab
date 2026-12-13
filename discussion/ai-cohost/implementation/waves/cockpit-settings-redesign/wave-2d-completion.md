# Wave 2D　ロールと性格の指示

2026-12-13 第2巡で[独立レビュー合格](../../reviews/cockpit-settings-redesign/wave-2d-review.md)。[合意](../../../architecture/cockpit-settings-redesign.md)・[担当境界](../../orchestration/cockpit-settings-redesign-wave-plan.md) に基づく。

## 変更と引き継ぎ

`apps/soul/agent/src/cockpit/` 以下の `ui/settings/role.mjs`、`ui/settings/role-styles.mjs`、`ui/conversation-instruction-editor.mjs` を変更。主画面、作成、性格を同じ枠内で切り替える。声の方式を切り替えても非表示の値を維持する。Discord で話し始めが固定されても保存値を置き換えない。場のロック、ロール保存と性格保存の反映時期、ロール共通の Fast と圧縮の独立操作を維持した。

シェル側の性格の未保存確認・通知・詳細からの復帰と追加スタイルの静的配信試験は 2F と分担。RoleTab はロール選択、作成、保存、Fast、圧縮の失敗を報告する。初回レビューで遅い応答時にフォーカスが消えると判明。第2巡で処理中の再送を防ぎながらボタンのフォーカスを保つよう修正した。

## 検証

- `cockpit-ui-settings.test.mjs`、`cockpit-ui.test.mjs` のロール関連検査を更新。`cockpit-ui-discord-g.test.mjs` と合わせて Node 103 件成功。実装担当の型検査、末尾空白検査も成功。
- リポジトリ直下で `node apps/soul/agent/src/cockpit/settings-role.browser.mjs`。Chromium の 1280×800、360×640、320×480 で通常、長文、作成、性格、失敗などを確認し、画像21枚を `tmp/cockpit-settings-wave-2d/` に保存。見本に合わせつつ、狭幅は縦積みにした。
- 150 ms 遅延した模擬 409 で保存、適用、作成、性格保存、初期化のフォーカス維持・自発移動・重複送信防止を確認。独立レビューでも3幅と Node 103 件を再実行し成功。

現用設定・実記憶・実サービスを使わず、Chromium の作業場所とログを tmp に隔離。全タブの位置比較と通知からログを経由した復帰は Wave 3 に引き継ぐ。
