# Wave 1A　見る窓の共有と Windows 受音の完了記録

独立レビューは第2巡で合格。画面と窓音は同じ窓を PID・HWND・プロセス開始時刻で識別する。窓音には選択した窓のプロセスと子プロセスの再生音だけを使う。同名候補が複数ある間は対象の確定を待つ。最小化中は撮影が `minimized` を返し、窓とプロセスが有効なら受音は続く。[計画](../../orchestration/window-audio-wave-plan.md) · [合意](../../../architecture/window-audio.md) · [独立レビュー](../../reviews/window-audio/wave-1a-review.md)

## Wave 2 からの接続

- [窓音の管理](../../../../../apps/soul/agent/src/window-audio/window-audio-capture.mjs)の `createWindowAudioCapture({ onPcm, onState })` は `setTarget(titleOrNull)`、`stop()`、`getState()` を返す。状態は `{ status, generation, target, error? }`。`status` は `idle`、`resolving`、`starting`、`capturing`、`failed`、`ended`。エラーは `{ kind, message }` で、同名は `ambiguous`、窓なしは `notFound`。有効な場で窓音がオンのときに見る窓のタイトルを設定する。設定のオフ、場終了、VC 退出・移動では `stop()` で取得と再解決を止める。場や VC が変わってもタイトルが同じなら、新しい場を始める前に `stop()` を呼ぶ。
- `target` は [窓解決](../../../../../apps/soul/agent/src/eyes/window-target.mjs)と共通の `{ title, pid, hwnd, processStartedAt, key }`。`hwnd` と `processStartedAt` は文字列。窓音が有効な対象の撮影では `getState().target` を `captureWindow(title, { ...options, target })` または `residentCapture.capture(title, { ...options, target })` に渡す。`createVisionHistory` の `captureImpl` をラップし、OCR には配信の対象として同じアダプターを使える。対象未確定時は `notFound` を返す。固定窓の画像の `windowIdentity` は `target.key` で、出力直前にも対象を照合する。撮影開始時の取得世代と完了時の現行世代を比べ、古い結果を保管しない。窓音オフでは従来のタイトル指定を使う。音声初期化失敗時も解決済み対象を保持して撮影できる。
- `onPcm` は `{ generation, target, pcm, sampleRate: 44100, channels: 2, startedAtMs, endedAtMs }`。PCM はステレオ S16LE。末尾時刻は WASAPI の QPC と PCM フレーム長から、Node の `performance.timeOrigin` に対応する Unix ミリ秒の小数で渡す。Wave 1B の `pushPcm({ pcm, endedAtMs })` はこの形式をそのまま受け、内部で人と共通の単調時計に変換する。WASAPI が無音を通知したパケットはゼロ PCM として渡し、サンプル欠損は時刻の隙間に反映する。
- 切替、停止、終了、取得失敗で世代が失効する。`onState` で履歴を破棄し、PCM の受理、準備済み音声の送信直前、送信済み境界の確定では現行の取得世代を照会する。消失、同名の曖昧さは選択中に再解決を続け、復帰したら新しい世代を使う。ヘルパー初期化に失敗した同一対象は再解決を続け、対象が替わるか選択をやり直すと取得を再試行する。
- Windows Build 20348 以降が必要。Windows PowerShell 5.1 の `Add-Type` で[受音ヘルパー](../../../../../apps/soul/agent/src/window-audio/process-loopback.cs)を対象ごとに起動する。追加インストールや事前ビルドは不要。ブラウザーのタブ単位の音の分離は保証できない。[Microsoft の動作要件](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/)

## 検証

- 第1巡で、同一プロセスの同名トップレベル窓が二つあると一方を選ぶことを実機で確認した。窓音の解決に可視トップレベル窓の列挙を使い、片方が最小化されていても曖昧さを検知するよう変更した。固定対象の単発・常駐撮影と PCM は、結果の出力直前にも窓の同一性を再確認する。
- 実装担当と独立レビュー担当がそれぞれ単体 107 件を実行し、全件合格。対象の `git diff --check` も通過した。
- Windows build 26300 の[隔離実機試験](../../../../../apps/soul/agent/scripts/preflight-window-audio.mjs)で、対象だけ・別アプリだけ・同時・対象の子も含む同時再生を計測した。独立再試験で、同時再生した対象 523 Hz・子 719 Hz・別アプリ 997 Hz の PCM 振幅はそれぞれ 1197.84・1196.86・0.75。最小化中も受音を継続した。起動していない対象、同名窓、同名の解消、プロセスが生きている間の窓閉じ、別プロセスでの再起動、切替、停止後の PCM 抑止を確認した。
- 独立実機試験で切替から取得開始通知まで 788.0 ms、停止呼び出しからヘルパー終了まで 7.2 ms。測定区間の末尾と最終 PCM の時刻差は 3.6〜16.0 ms。専用のテスト窓と合成音のみを使い、PCM はメモリ上で評価した。通常の音量と既定デバイスは維持した。
- 描画や PCM 出力と同時の HWND/PID 強制再利用、実ゲーム・ココフォリア・通常の場と VC、長時間負荷は未検証。場・発話推論への接続、モデルのステレオ入力受理、統合後の画像・音声の世代照合は Wave 2 の試験に含める。

```powershell
node --test apps/soul/agent/src/window-audio/window-audio-capture.test.mjs apps/soul/agent/src/eyes/*.test.mjs
node apps/soul/agent/scripts/preflight-window-audio.mjs
git diff --check
```
