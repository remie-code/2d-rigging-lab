# Wave 3　短期記憶の状態を知らせ、対象を確認して消す

[計画](../../orchestration/cohost-short-term-memory-wave-plan.md) ・ [場の開閉](wave-2-completion.md) ・ [独立レビュー](../../reviews/cohost-short-term-memory/wave-3-review.md)

## 状態と操作

Gnome B が `apps/soul/agent/src/cockpit` の `cockpit-server.mjs`、`http/cockpit-http-server.mjs`、`startup/run-cockpit.mjs`、`startup/conversation-session.mjs`、`startup/short-term-memory.mjs` と関連テスト、`src/memory/short-term-memory-store.mjs` を担当した。

- 公開する短期記憶の情報はロール、状態、前回の保存日時と契機、引き継げた時点、失敗した段階に絞った。ファイルが変わると更新する。連続40回の状態取得で記録の本文を読んだのは1回。生の例外や会話の内容は通知に含めない。
- 保存失敗後に前回の記憶を読み込めても欠落の注意を残す。再起動後に失敗した保存の種類が分からなければ保存失敗と表示する。前回が途中の記録、あるいは欠落のおそれがあれば、引き継げた時点を本人に日本時間で伝える。時点が不明ならその旨を伝える。日記を読む判断は本人に委ねる。初回と意図的なリセット後には失敗を伝えない。
- `POST /api/short-term-memory/reset` は閉場中、明示確認済み、対象が現在のロールと一致するときだけ許可。開閉中、リクエスト中のロール切替や再開場、表示と保存先の不一致を拒否。リセット対象はそのロールの短期記憶と失敗の印だけ。

## 表示と検証

Gnome C が同じ `src/cockpit` 内の `ui/app.mjs`、`ui/rows.mjs`、`ui/settings-drawer.mjs`、`ui/settings/memory.mjs`、`ui/settings/notifications.mjs`、`settings-short-memory.browser.mjs` を担当。復元、途中保存、最終保存、リセットの成功はログに残し、失敗は既存の通知でも知らせる。リセット失敗は操作した画面で応答をもとに知らせる。

第1巡で、設定を閉じていると配信画面で失敗トーストが見えないことと、最大長のロール ID で操作位置が動くことを再現した。C が設定を閉じているときは会話欄の見出し横に短期記憶の失敗を表示し、詳細から既存ログの該当行を開けるようにした。対象ロール ID には等幅フォントと折り返しのための高さを確保した。

独立レビューは第2巡で合格。独立試験92件と Chromium 5寸法で確認した。SSE 接続前の失敗通知は再配信されないため、接続後は状態表示で確認する。

## 試験の再現

`apps/soul/agent/src/cockpit` から、実際に使用中の場や記憶を使わずに実行した。

```powershell
node --test startup/short-term-memory.test.mjs
node --test cockpit-ui.test.mjs cockpit-page.test.mjs settings-details.test.mjs ../../scripts/cockpit-settings-notifications.test.mjs
node settings-short-memory.browser.mjs
node settings-details.browser.mjs
node settings-operation.browser.mjs
node settings-cross-layout.browser.mjs
```

- サーバー側は新規11件を含む308件と結線5件に合格。[前回の試験](wave-2-completion.md)の9ファイルに `startup/short-term-memory.test.mjs` と `cockpit-server-domain-e.test.mjs` を追加した。実際の Cockpit HTTP と SSE には架空の保存先とロールを使った。
- UI の70件と4本のブラウザ試験に合格。合成 HTTP と SSE を使う Chromium で1280×800、760×640、721×800、360×640、320×480を検査。最長32文字の ID も全文を読み取れ、長い対象名と保存先、確認中・失敗時にもボタンの位置は変わらなかった。
- レビュー担当が実際の Cockpit サーバーを一時ポートで起動し、架空のロールとメモリー上の消去処理に Chromium を接続。確認後の POST が200で、SSE により未保存への遷移、リセット無効化、ログへの追記を確認した。実際の通話、稼働中の場、本人の日記や記憶には触れていない。全体の接続は次の Wave に引き継ぐ。
