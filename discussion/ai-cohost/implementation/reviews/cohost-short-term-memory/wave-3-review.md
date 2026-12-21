# 短期記憶 Wave 3　通知とリセットの独立レビュー

**第2巡で合格。ループ 2 / 2（上限 5）。** [計画](../../orchestration/cohost-short-term-memory-wave-plan.md)、[合意](../../../cognition/conversation-continuity.md)、[方式 C の実験](../../../experiments/conversation-continuity-2026-12-20.md)、[Wave 2 の結果](../../waves/cohost-short-term-memory/wave-2-completion.md)を参照。Wave 1・2 を含む作業ツリーを照合した。以下は `apps/soul/agent/src/cockpit` からの相対パス。

## 第2巡の再確認

第1巡の2件は解消し、Wave 3 の範囲に残る要修正事項はない。

1. `ui/app.mjs` が設定を閉じている間に会話見出し横で既存の通知を表示する。通常画面に出るのは短期記憶の失敗のみ。復元、途中保存、最終保存の失敗で他のボタンの位置を保ち、重ならず、詳細から該当ログ1件を選択する。設定を開いた後も二重表示がない。
2. `ui/settings/memory.mjs` が対象 ID を等幅で表示し、狭い画面では折り返し、広い画面では操作に必要な幅を確保した。m と w をそれぞれ32字並べた ID で全文が枠に収まり、確認前後を含めリセット・今日を記録・パネルの矩形が変わらなかった。

## 第1巡の差分

1. **通常画面では失敗トーストが見えない。** `ui/app.mjs` は失敗を報告するが、`ui/settings-drawer.mjs` は設定を開いている間だけ通知を描画する。模擬の最終保存失敗を設定を閉じた状態で送ると、1280×800、360×640、320×480 のいずれも `.settings-notice` は0件。直後に設定を開くと1件。既存試験は設定を開いてから失敗を送っていた。設定を開かなくても通知が見え、ログが重複せず、操作を覆わないことを試験する。
2. **有効な最長のロール ID でボタンが移動する。** `ui/settings/memory.mjs` の対象表示は狭い画面で2行分を確保するが、`trial` から m を32字並べた ID に替えると3行になる。360×640 でリセットの上端は365.97から388.34、320×480 で301.36から323.73になり、「今日を記録」も約22px移動した。721×800 と760×640 では消去確認中に対象が2行になり、キャンセルの上端が約11px動いた。確認対象が読め、長い名前・保存先に加えて ID でも位置を保つことを検査する。

## 設計と試験の適合

| 観点 | 確認した経路と結果 |
| --- | --- |
| 対象と閉場 | `startup/run-cockpit.mjs` の実効ロールと `startup/short-term-memory.mjs` の状態が一致する。UI は二段階で確認し、対象切替で確認を取り消す。`cockpit-server.mjs` は JSON の明示確認に加え、読取りの前後でロールと場の世代、記録中かを検査する。開場中・開閉途中・別ロール・不正な確認は拒否。日記と他ロールの保持、消去失敗後の再試行を試験した。 |
| 欠落の通知 | `../mind/codex-session-memory.mjs` から初回の入力へ案内を渡す。途中保存・保存失敗時は引き継げた会話の時刻を日本時間で伝え、復元不能なら不明と伝える。日記を読む判断は本人に委ねる。初回・正常な最終保存・リセット後は案内なし。 |
| 再起動とログ | `../memory/short-term-memory-store.mjs` の本体と失敗の印を読み直す。ストア再作成後にも失敗と旧版の時刻が残り、次の保存成功で消える。破損と読出し障害も区別。SSE は公開項目に限定し、成功はログ行、失敗は通知履歴に記録。例外・本文を表示しない。 |
| 画面 | `ui/app.mjs` が状態を受け取り、記憶タブに状態・最終保存日時・保存契機を表示。`ui/rows.mjs` と `ui/settings/notifications.mjs` が復元・途中保存・最終保存・リセットを扱う。長い名前・保存先と失敗応答は既存試験で検査。上記2点は追加検証で判明した。 |

## 検証結果

第2巡は以下の5ファイルに `settings-details.test.mjs` を加え、92件中92件合格、スキップなし。`git diff --check` も成功。両巡の重複分は合算しない。

- 更新された `settings-short-memory.browser.mjs` はスクリーンショットの保存を省き、独立に Chromium で1280×800、760×640、721×800、360×640、320×480 の全検査に合格した。担当は `settings-details.browser.mjs`、`settings-operation.browser.mjs`、`settings-cross-layout.browser.mjs` の回帰も合格と報告した。
- 第1巡と同じ隔離サーバーで、Chromium が実際の SSE に接続した後に最終保存の失敗を送信。通常画面の通知からログが1件選択され、その後の消去と状態・ログの更新も成功した。接続成立前に送った診断イベントは受信できないため、再接続時の判断は状態表示に依存する。

第1巡は次の5ファイルを独立に実行し、90件中90件合格、スキップなし。担当報告の後に追加された表示ロール不一致と消去失敗からの再試行を含む。

```powershell
node --test startup/short-term-memory.test.mjs ../memory/short-term-memory-store.test.mjs cockpit-ui.test.mjs cockpit-page.test.mjs ../../scripts/cockpit-settings-notifications.test.mjs
```

- 別途、`createCockpitServer` をポート0、`cockpitHtmlPath`、架空ロールとメモリー上だけの消去処理で起動し、Chromium から操作した。確認後の実際の POST は200。SSE で未保存、リセット無効、ログにリセット行が現れた。
- 担当の `settings-short-memory.browser.mjs`、`settings-operation.browser.mjs`、`settings-cross-layout.browser.mjs` は合格報告。前者の試験内容と `tmp/cockpit-short-memory/` の320・1280の失敗画像を確認し、同じ模擬 HTTP・SSE の条件で通知と最大長 ID を独立検査した。

## 裁量と残課題

再起動後は失敗の印から「一部欠落の可能性」と表示する。操作中の詳細な失敗段階は保持しない。リセット失敗は操作した画面の POST 応答で通知し、SSE と二重に数えない。保存先自体に失敗の印を書けない場合は再起動後の識別に限界がある。実運用の場・記憶・ロールには触れていない。実推論での引継ぎと本人確認は Wave 4 に残る。
