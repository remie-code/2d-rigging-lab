# 視覚の直感を操縦席で使う　Wave 3 独立レビュー

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [実配信での合意](../../../cognition/visual-intuition-live.md) ／ [Wave 2 の接続契約](../../waves/visual-intuition-live/wave-2-completion.md)

## 判定と再現条件

総合判定は**合格**。レビューは最大5巡のうち3巡。初回にVC変更時の待機応答と撮影失敗の通知を、2巡目に撮影復旧後の再発の表示を差し戻した。

専用ツリーで Node.js v24.19.0 を使い、窓・音声・Discord・推論・保存先を隔離した。以下は `apps/soul/agent` から実行する。ブラウザ試験は Playwright 1.60.0 と Chromium 1223 を使う。既存ブラウザのプロファイルは使わない。

```powershell
$env:TEMP = (Resolve-Path ../../../tmp).Path
$env:TMP = $env:TEMP
$env:SOUL_WGC_FIXTURE = '0'
node --test "src/cockpit/cockpit-server*.test.mjs" "src/cockpit/cockpit-settings-store*.test.mjs" "src/cockpit/visual*.test.mjs" "src/eyes/*.test.mjs" "src/visual-intuition/*.test.mjs" scripts/cockpit.test.mjs
node --test "src/cockpit/cockpit-ui*.test.mjs" "src/cockpit/view-logic/*.test.mjs" src/cockpit/cockpit-static-assets.test.mjs src/cockpit/cockpit-page.test.mjs scripts/cockpit-settings-notifications.test.mjs
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:USERPROFILE 'AppData/Local/ms-playwright'
node src/cockpit/settings-visual-intuition.browser.mjs
```

## A　設定保存、指定窓、場とVCの移動

[サーバー](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)、[保存](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs)、[起動時の注入](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)、[待機処理](../../../../../apps/soul/agent/src/cockpit/visual-thinking.mjs)、[Discord統合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs)を確認した。

- 配信とDiscordの両方が初期ON。設定APIは対象の場と真偽値を検査し、保存成功後に状態を更新する。再起動後も場別に復元でき、壊れた設定ファイルには上書きしない。OCR・直接音声・窓の音・通常会話の自発設定を維持する。
- 本番起動時は共有カメラの `captureForObservation` を注入する。場が開き、指定窓があり、DiscordではVCに接続している間だけ観測する。模擬撮影で起点から2秒後に、起点・1秒後・2秒後の順に画像を渡し、直感OFF後もOCRと通常画像を使えた。設定変更は状態のSSEに反映され、直感の経過は専用のSSEで届く。
- 初回は既存699件すべて成功。追加検証では「旧VCで保留した直感と人の発言を、新しいVCへ持ち込まない」を基に、単独推論を保留し、転写、手動要求の有無、次の直感、直感OFFまたは窓解除、接続変更、旧推論の解放の順に操作した。外部移動と切断後の復帰の計8条件で失敗。手動ありでは問い合わせ2回、発話1回。手動なしでは前の発言の再判定1回。明示退出・再参加の4条件は成功した。
- 2巡目は会話の接続先を撮影状態から独立して管理する変更を確認した。同じVCに留まる場合を含む16件を追加して715件すべて成功。接続変更時は待機手動応答が `inactive` になり、問い合わせ1回、発話0回、旧発言の再判定0回。同じVCなら手動応答か通常判定を維持した。
- 独立の追加確認では `checkDeferredVisualReply` の接続変更後、旧推論の解放前に「新しい部屋の発言」を転写した。直感OFF・窓解除 × 外部移動・切断復帰・退出再参加 × 手動有無の12条件すべてで、その新着を含む判定が1回、旧手動応答からの発話が0回だった。

## B　両設定画面とログ

[設定の反映](../../../../../apps/soul/agent/src/cockpit/ui/app.mjs)、[切替と保存](../../../../../apps/soul/agent/src/cockpit/ui/settings/preparation.mjs)、[ログへの追加](../../../../../apps/soul/agent/src/cockpit/ui/rows.mjs)、[表示文言](../../../../../apps/soul/agent/src/cockpit/view-logic/visual-intuition.mjs)、[ブラウザ試験](../../../../../apps/soul/agent/src/cockpit/settings-visual-intuition.browser.mjs)を確認した。

- 表示・静的配信の試験360件が成功。直感専用の更新番号により、古い保存応答を受けても新しいSSEの設定を巻き戻さない。起点、保留、統合、見送り、思考開始、通常の応答への合流、待ち時間、本人の沈黙、発話抑止、発話、失敗を区別できた。直感専用のログ行には窓名・画像・応答本文・例外の生の文字列を表示しない。既存の画像確認用イベントは別経路で届く。
- 実際の `cockpit.html` に模擬HTTP・SSEを使い、配信とDiscordの各1280×800、360×640、320×480の6条件で成功。レビュー時は既存画像を残すため撮影を省き、高さを追加で測った。1280幅では両方の表示領域と内容の高さが615pxで一致した。狭い画面では縦にスクロールでき、横あふれはなかった。長い窓名と発言を与えても切替後や保存失敗後のスイッチ位置が変わらず、再試行、遅い保存応答、エラー絞り込みと詳細表示、直感イベントで会話欄が変わらないことを確認した。既存9本27条件の合格は実装側の報告で、独立再実行の件数には含めない。

## C　撮影の失敗と復旧後の通知

[観測](../../../../../apps/soul/agent/src/eyes/visual-observation.mjs)、[撮影の世代と失敗の試験](../../../../../apps/soul/agent/src/eyes/visual-observation.test.mjs)、[共有カメラからの統合試験](../../../../../apps/soul/agent/src/visual-intuition/visual-experience.test.mjs)を確認した。

1. 初回は `createVenueWindowCapture` の窓照合を `{error:{kind:"failed",message:"private"}}` に固定した。模擬窓で通常履歴を1枚にし、`captureForObservation` で4回連続取得すると状態が `failed` になっても直感の失敗通知は0件だった。撮影側がエラーを値で返す場合を拾っていなかった。
2. 2巡目は同じ条件で通知1件。例外、`failed`、遅い `timeout` が続いても有効な画像が戻るまで1件に抑え、復旧後の次の失敗では再度通知した。短い欠落、最小化、中止、窓なしは従来の欠落処理を維持する。イベントには窓の識別子やエラー本文が入らない。観測・経験の131件すべて成功。
3. ただし、この試験の `h.events` に `venue: "stream"` を補い、空のログに対し順に `feedAfterSseEvent(feed, "visualIntuition", event, event.atMs)` を適用すると、1000000msの失敗と1002100msの再発に続いてリセットが届き、失敗行は1件しか残らなかった。最初の復旧で画面の変化を検出しない場合、画面側が同一文言の連続した通知をまとめていた。
4. 3巡目は撮影側だけで連続失敗を抑えるように変更した。上の統合試験の実際のイベントを再び渡し、失敗2行に別々の時刻と行番号が付き、その後にリセット行が続くことを確認した。配信とDiscordでこの並びを試験し、再発を含むブラウザ試験6条件も改めて成功した。

## 集計と未確認事項

最終版で最初のコマンドが717件、次のコマンドが360件、計1,077件成功。撮影と経験の131件は717件に含む。途中の699件と715件、追加の模擬条件、実装側と重複する試験は合算していない。ブラウザの6条件は別集計。

同じVCで撮影だけを止めたときは待機中の通常応答を残し、外部移動や切断では応答の待機を取り消す。この区別と、撮影の障害1期間につき失敗行1件という運用を妥当と判断した。実配信、実際のDiscord接続、実窓の取得負荷、長時間の変化、本人が感じる会話のテンポや共有感は今回の判定に含めない。後続のWave 4と本人評価で確認する。
