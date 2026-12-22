# 視覚の直感と黙る選択　Wave 3 の配信・Discord 設定

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [合意](../../../cognition/visual-intuition-live.md) ／ [前回の会話への接続](wave-2-completion.md) ／ [独立レビュー](../../reviews/visual-intuition-live/wave-3-review.md)

独立レビューは3巡で合格。最終版でサーバ・観測系717件、画面系360件、隔離した画面6条件を独立確認した。観測単体と結合の131件は717件に含む。

## 使い方と設定

配信と Discord の各準備画面で「画面の直感」を切り替える。既定は両方 ON。指定した窓があり、場が開いている間に観測する。Discord は VC への参加中に限る。自発発話を OFF にした場合も、直感を ON にしていれば黙って考えられる。直感の切り替えで自発発話・通常の画像履歴・OCR・音声の設定は変えない。

- 起点、確定と保留、慣れによる見送り、複数のきっかけの統合、単独の思考、通常応答への合流、沈黙の選択、発話抑止、発話・失敗をログの「直感」から追える。会話欄に思考用の行を追加しない。
- ログは画面を開いている間の表示。連続する同じ場の観測失敗をまとめる。窓名・画像・応答本文・例外の原文は直感ログに入れない。
- 設定取得前は操作を止め、保存成功後に切り替える。失敗時はエラーを確認して再試行できる。更新番号が古い応答では設定を巻き戻さない。

## 場と画像の寿命

Gnome A が `apps/soul/agent/src/cockpit/` のサーバ、設定ストア、HTTP、起動、思考の制御と関連試験を担当した。`streamVisualIntuitionEnabled` と `discordVisualIntuitionEnabled` を既存設定に保存し、欠けている場の値は ON とする。`GET /api/visual-intuition` と `POST /api/visual-intuition` は両場の真偽値 `visualIntuition` と更新番号 `visualIntuitionRevision` を返す。POST の入力は `{venue, enabled}`。状態通知にも値と更新番号が入り、SSE の `visualIntuition` には場の種類が付く。

窓の変更・解除や直感 OFF で、未送信の画像とまだ発声していない単独の応答を無効にする。同じ場での手動応答は維持する。場を閉じたり VC を離れたりしたときは待機中の手動応答と、旧 VC の人の発言を使った後続判定も取り消す。

## 操作と画面の確認

Gnome B が `src/cockpit/ui/` の準備画面・通知・ログ、`view-logic/visual-intuition.mjs` と画面試験を担当した。Playwright 1.60.0・Chromium 1223 で外部通信を模擬した。新設の配信・Discord 各3条件は1280×800、360×640、320×480。既存の設定試験9本27条件と合わせて33条件で操作できた。1280×800で見つけた縦のはみ出しは、説明文の配置と見出しの間隔を調整して解消した。長い窓名、切り替え前後の位置、保存失敗と再試行、遅い応答、ログの表示を確認。手元の画像は専用ツリーの `tmp/cockpit-visual-intuition/` にある。

## レビューで見つけた二つの問題

1. 単独で考えている間に直感を OFF にするか窓を解除し、その後に別 VC へ移動したり切断から復帰したりすると、古い接続で待っていた手動応答や判定が残った。撮影と別に VC の変化を記録するよう改めた。同じ VC では通常応答を残す対照条件を含め、16件を追加した。さらに独立レビューで、移動先の人の発言を旧思考の終了より前に入れた12条件でも、新着だけが判定されることを確認した。
2. WGC が戻り値で失敗を知らせた場合に観測の失敗ログが出なかった。観測の元担当 Gnome C が `src/eyes/visual-observation.mjs` と観測・経験の試験を修正した。連続する失敗は一度だけ通知し、良い画像が戻った後の再発で再度知らせる。窓なし・最小化・中断や単発の欠落はこれまでの状態表示に従う。

再発の通知を画面側が同じ文面として消していたため、通知をまとめる処理を観測側に一本化した。連続4回の失敗は1件、回復後に再発すれば計2件となり、「エラーのみ」に切り替えても両方の時刻を確認できた。修正後は新しい直感画面・ログ・タブ横断の12条件を再実行した。

## 再現

専用ツリーの `apps/soul/agent` から Node.js v24.19.0 で実行。サーバ試験用の一時領域はこのツリーのルートの `tmp/`。Playwright の参照先は既存の Chromium 1223 がある場所に指定した。実配信、個人の設定、実際の VC は使っていない。

```powershell
$env:TEMP = $env:TMP = (Resolve-Path ../../../tmp).Path
$env:SOUL_WGC_FIXTURE = '0'
node --test "src/cockpit/cockpit-server*.test.mjs" "src/cockpit/cockpit-settings-store*.test.mjs" "src/cockpit/visual*.test.mjs" "src/eyes/*.test.mjs" "src/visual-intuition/*.test.mjs" scripts/cockpit.test.mjs
node --test "src/cockpit/cockpit-ui*.test.mjs" "src/cockpit/view-logic/*.test.mjs" src/cockpit/cockpit-static-assets.test.mjs src/cockpit/cockpit-page.test.mjs scripts/cockpit-settings-notifications.test.mjs
Get-ChildItem src/cockpit/settings-*.browser.mjs | ForEach-Object {
  node $_.FullName
  if ($LASTEXITCODE) { throw $_.Name }
}
```

模擬 WGC と既存の共有撮影・OCR のスケジューラ・会話処理で、直感を OFF にした後も通常撮影と OCR が同じカメラで続くことを確認した。実窓での頻度・負荷、長時間の照合とログ、本人の印象は後続の確認事項。
