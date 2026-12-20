# Wave 3　配信・Discord への接続と準備画面

2026-12-20。独立実機レビュー第2巡で合格。[独立レビュー](../../reviews/soul-wgc/wave-3.md)・[4 Wave 計画](../../orchestration/soul-wgc-wave-plan.md)・[合意した挙動](../../../architecture/window-capture.md)・[共通セッションと撮影時刻](wave-2.md)

`codex/soul-wgc` の起点 `d536441f` と Wave 2 の変更上で、Gnome A がサーバーと取得経路、Gnome B が両準備画面と操作試験、Review-Sylph が独立検証、Orch-Sylph が結果の集約を担当した。実機試験は順に行い、稼働中の Cockpit、実際の会話と記憶は使わなかった。

## 窓の共有と後片付け

[起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)から、[場ごとの取得処理](../../../../../apps/soul/agent/src/cockpit/venue/window-capture.mjs)を発話、画像履歴、配信で有効な OCR に接続した。窓の音声を使う場合は、音声側で特定した対象へ画像も固定する。Discord の VC が未接続の間の手動発話では、その回だけ独立して画像を取得する。退出や閉場では履歴と取得プロセスを片付ける。

[サーバー](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)は HTTP と SSE で `windowCapture.stream.state` と `windowCapture.discord.state` を返す。撮影結果で状態が変化したときだけ通知を追加し、同じ失敗を繰り返すたびに通知を増やさない。閉場中は窓の設定があれば「待機中」、なければ「未設定」を示す。静止時の実フレーム保持と10秒後の再検証は Wave 2 から継続する。更新を通知しない障害と静止した絵はその間見分けられないことがある。

## 準備画面

[配信](../../../../../apps/soul/agent/src/cockpit/ui/settings/stream.mjs)と [Discord](../../../../../apps/soul/agent/src/cockpit/ui/settings/discord.mjs)で[同じ6状態](../../../../../apps/soul/agent/src/cockpit/ui/settings/preparation.mjs)を表示する。緑色は「取得中」のみに使う。長いタイトルと短いタイトル、状態の文字数の違いで選択欄や設定項目を動かさない。

## 実 WGC と合成窓の結合

通常権限、Windows 11 x64。実行ファイルの SHA-256 先頭は `9A1729B6EF822968`。[結合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs)の実機部分を単独で動かす。環境変数をこのコマンドの PowerShell プロセスだけで設定する。

```powershell
$env:SOUL_WGC_FIXTURE='1'
node --test --test-name-pattern="WGC 実機" apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs
```

A の実機試験は 1/1 件成功。合成窓 1280×720 から OCR に同解像度、配信の発話に 1024×576 の赤（RGB 254、0、0）を渡した。最小化中の視覚を要求する手動発話は失敗し、復帰後は新しい緑（0、255、1）を確認した。模擬 Discord にも緑が届いた。発話への入力と SSE ログの JPEG が一致し、配信の停止と VC 退出で各取得プロセスの終了コードは0だった。

## 再選択と応答順の修正

- 先行レビューで、別の操作欄から窓を選び直した後に Discord の準備だけが古い名前を示す可能性が分かった。準備画面に戻ったときに専用 API から対象を読み直し、遅れた過去の応答を破棄する。公開スナップショットへ Discord の窓名を追加しない。
- 配信・Discord で保存済みの対象が見つからない場合は「（今は見当たらない）」を付けて選択欄に残す。別の窓が先頭にあっても勝手に切り替えない。[候補の表示](../../../../../apps/soul/agent/src/cockpit/view-logic/settings.mjs)では「末尾空白2」など、実際の窓名で見分けにくい空白の数を示す。値は元の窓名で保存する。配信では実窓を選んで「適用」、Discord では選ぶと自動で保存する。
- 両方の状態またはタイトルが変化したときだけ `windowCaptureRevision` を更新する。時刻と前回値に1を足した数の大きい方を使う。[画面側](../../../../../apps/soul/agent/src/cockpit/ui/app.mjs)では SSE の新しい状態が古い POST 応答で上書きされることを防ぐ。版のない既存形式同士でも表示できる。

## 自動試験と操作試験

第1巡の SHA-256 先頭16桁はサーバー `FF83E3006A87C90A`、場ごとの取得処理 `F414A6819BC76EA7`、画面の状態更新 `FE4F636C3A409B7F`、準備画面のブラウザー試験 `0298553D6D6F337D`。自動試験は実機試験用の環境変数を付けずに行った。

```powershell
node --test apps/soul/agent/src/cockpit/cockpit-server*.test.mjs apps/soul/agent/src/cockpit/cockpit-settings-store*.test.mjs apps/soul/agent/src/discord/discord-experience*.test.mjs apps/soul/agent/src/eyes/*.test.mjs apps/soul/agent/src/cockpit/venue/window-audio.test.mjs apps/soul/agent/src/window-audio/window-audio-capture.test.mjs apps/soul/agent/scripts/cockpit-discord-*.test.mjs apps/soul/agent/scripts/cockpit-stream.test.mjs apps/soul/agent/scripts/cockpit.test.mjs apps/soul/agent/src/mind/fire-orchestrator.test.mjs
Push-Location apps/soul/agent/src/cockpit
node --test cockpit-ui*.test.mjs settings-select.test.mjs view-logic/*.test.mjs cockpit-static-assets.test.mjs
Pop-Location
node apps/soul/agent/src/cockpit/settings-preparation.browser.mjs
node apps/soul/agent/src/cockpit/settings-log.browser.mjs
```

- A の関連回帰は 938/938 件成功。実際のサーバー・発話・履歴・OCR の処理に模擬のカメラと Discord を組み合わせ、1枚・3枚、履歴 500 ms と OCR 1,300 ms、同時2サイズ、6状態の HTTP と SSE、失敗反復、音声との対象一致、変更途中の遅い応答、VC 未接続中の単発取得、移動・退出・再入室・終了、送信ログを確認した。
- B の画面関連回帰は 349/349 件成功。既存環境と同じ Playwright 1.60.0 の依存3件を専用ツリーに配置し、`PLAYWRIGHT_BROWSERS_PATH` は既存のブラウザーがあるディレクトリを指定した。Chromium 1223 で [準備画面](../../../../../apps/soul/agent/src/cockpit/settings-preparation.browser.mjs)と [送信ログ](../../../../../apps/soul/agent/src/cockpit/settings-log.browser.mjs)の試験を順に実行し、どちらも成功した。ブラウザーには合成データを渡し、実サーバーへの接続は別の結合試験で検証した。
- 画面サイズ 1280×800、360×640、320×480 で状態・窓の選択欄・枚数欄の矩形とフォーカス、長い名前、失敗を繰り返しても一時通知が増えないこと、末尾の空白2字と前後の空白の保存を確認した。Discord では別経路での変更・解除後の再表示と古い GET の破棄、配信では一覧にない旧設定の維持、ログでは送信画像4枚の表示も確認した。

## 独立レビュー後の修正

第1巡で独立担当の Node 384/384 件、実機 1/1 件、準備画面とログの3寸法が通った。実際の WGC から模擬の推論へ渡した画像は3回ともログと一致した。一方、Discord の窓名の読み込みに失敗したとき、実際の取得が続いていても選択欄と音声欄が共有を解除したように案内する問題が判明した。

第2巡では、対象名を確認している間と確認に失敗した場合に「見る窓を確認中」「見る窓を取得できません」を表示する。撮影状態は SSE で確認した値を維持する。読み込みの失敗時は「一覧を更新」で再試行できる。対象がないことを確かめてから「使わない」と音声欄の未選択案内を出す。

B が [Discord の準備](../../../../../apps/soul/agent/src/cockpit/ui/settings/discord.mjs)（SHA-256 先頭 `F536FC53D7FEC120`）、[音声欄](../../../../../apps/soul/agent/src/cockpit/ui/window-audio-settings.mjs)（`34F6A2C7B6EEC388`）、[音声欄の判定](../../../../../apps/soul/agent/src/cockpit/view-logic/window-audio.mjs)（`03106221B6DB1902`）とテストを修正した。画面回帰 349/349 件、準備画面のブラウザー試験（`390B06D855CEF677`）3寸法に再合格した。専用 GET の遅延、409 応答、一覧更新後の新しい対象、別経路での解除、古い応答の到着を順に検証した。

独立担当も画面回帰 349/349 件と隔離 Chromium の準備画面3寸法を再実行した。読込中と 409 応答時に取得中の表示と対象名の確認状況を正しく分け、解除後の古い応答が状態を上書きしないことを確認した。実際の VC、音声機器、外部サービスへの送信はこの試験に含めていない。
