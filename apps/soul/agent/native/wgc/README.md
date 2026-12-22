# 選択した窓を取得する Windows 用ヘルパー

Cockpit の配信・Discord の見る窓に使用する。動作を確認した環境は Windows 11 x64、D3D11 対応 GPU、Node.js 24。通常の対話セッションで実行する。権限の昇格、カーソル撮影、Windows の撮影枠を消す処理は行わない。

## ビルドと配置

Visual Studio 2022 または Build Tools の「C++ によるデスクトップ開発」と、C++/WinRT ヘッダーを含む Windows SDK が必要。検証には VS 17.13.6、SDK 10.0.22621.0 を使用した。リポジトリのルートで次を実行する。

```powershell
.\apps\soul\agent\native\wgc\build.cmd
if ($LASTEXITCODE -ne 0) { throw "WGC build failed" }
Get-FileHash .\apps\soul\agent\native\wgc\dist\soul-wgc.exe -Algorithm SHA256
```

出力は x64、Release、静的 CRT。ビルド成功時の `native/wgc/dist/soul-wgc.exe` を、同じ版の `apps/soul/agent` 配下に同じ相対パスで配置する。配布前後に SHA256 の一致を確認する。配布先には VS と SDK は不要。`dist/` は Git 対象外なので、ソースを取得した環境ではビルドか実行ファイルの配置が必要。更新時は使用側の `stop()` が完了してから差し替える。

### 配布前の確認

`soul-wgc.exe` がネイティブ側の配布物。`wgc.obj` は不要。実行ファイルは JavaScript モジュールの位置を基準に探す。起動時の作業ディレクトリや PATH によって別の版を選ばない。更新後は配布先のリポジトリのルートで `node apps/soul/agent/scripts/preflight-eyes.mjs` を実行する。一覧から試験窓を見つけ、識別情報を照合して赤い画像と文字の描画を確認する。画像はメモリ内だけで扱う。

配布前に、同じ版の Agent の npm 依存がある開発環境で次も実行する。

```powershell
node apps/soul/agent/scripts/wgc/check-package.mjs
```

リポジトリの `tmp/` に空のディレクトリを作り、配布用 exe と単独試験に必要なファイルをコピーして SHA-256 を照合する。次にサーバーのコードと読み込みに必要な SDK を加え、`scripts/cockpit.mjs --help` を確認してから、隔離した配信と模擬 Discord で結合試験を行う。子プロセスは仮のホームと一時ディレクトリ、Node と Windows の PATH だけを使う。運用中の設定・鍵・ロール・記憶はコピーしない。終了時に試験ディレクトリを削除する。同じ Windows 環境で配置を再現する試験で、別 PC や別 OS での互換性までは確認できない。

### 障害時の確認

- 「取得失敗」が続いたら、上記パスの exe と配布元で控えたハッシュを照合し、単独試験を行う。取得に失敗しても、見る窓以外を撮る経路はない。非対応環境や実行ファイルが見つからない場合も、画像なしで通常の会話を続ける。
- 「対象なし」は同名の窓が複数ある場合を含む。選び直す前に対象を一つに絞る。名前の末尾に空白があるゲームでは、空白が欠けた旧設定を一覧から選び直す。
- 本番では窓の一覧取得、タイトルからの対象解決、Windows OCR、音声用の処理で引き続き PowerShell を使う。画面取得はすべて WGC を使う。試験用の PowerShell は合成窓の作成・JPEG の検査と負荷計測も担う。
- 現在の WGC 実装は Windows の撮影枠を抑制しない。配信前にプレビューで枠の映り込み、フルスクリーンや保護された窓での実際の画像を確認する。表示の確認方法は [見る窓の操作手順](../../../README.md) を参照。

## 単独試験

```powershell
node --test apps/soul/agent/src/eyes/wgc-capture.test.mjs apps/soul/agent/src/eyes/window-capture-session.test.mjs apps/soul/agent/src/eyes/window-capture.test.mjs
node apps/soul/agent/scripts/wgc/check.mjs
node apps/soul/agent/scripts/wgc/bench.mjs
node apps/soul/agent/scripts/wgc/check-shared.mjs
node apps/soul/agent/scripts/wgc/check-static.mjs
```

最初のコマンドは実行ファイルも GUI も使わず通信と後始末を確認する。残りのコマンドではテスト用の窓が表示される。Windows PowerShell 5.1、WinForms、取得可能なデスクトップを使う。試験を同時実行しない。

- `check.mjs` は JPEG をメモリ内で復号し、中央の色と左上の白い目印、時刻、解像度、窓の識別子を検査する。静止・同名窓の背面・リサイズ・最小化中の絵の変更と復帰・同じプロセス内の別 HWND への再生成、終了、タイムアウト、通信断を試す。
- `bench.mjs` は 1280×720 の合成窓を対象に、WGC の初回と継続時の取得時間・負荷を計測する。白銀の城の計測は、ゲームを起動して対象が表示されている場合だけ `node apps/soul/agent/scripts/wgc/bench.mjs --silver` を使う。タイトル末尾の半角空白二つとプロセス名を確認する。ゲームの操作、別窓の代替撮影、画像のファイル保存や出力は行わない。
- 計測は同一の PID・HWND・開始時刻に固定し、長辺 1024、品質 75。起動から初回応答までを別に取り、その後 500ms 間隔で10回要求する。失敗時間も記録する。CPU はヘルパーの CPU 時間と全論理 CPU に対する割合、メモリはワーキングセットを示す。Windows パフォーマンスカウンターから約1秒ごとに5回、対象 PID で最も稼働した GPU エンジンの使用率の平均と、専用・共有メモリの最大値を出す。GPU サンプルがない場合は未計測。DWM、Node、ゲーム、OBS の負荷は含まない。撮影枠と配信映像への影響は別に確認する。

- `check-shared.mjs` は同じ合成窓で履歴と OCR を直列または同時に各10組取得し、解像度、時刻、再作成回数と負荷を調べる。さらに色の切り替え直後、曖昧な窓、待機中の最小化・復帰と消失、異常終了後、再開後の絵を確認する。
- `check-static.mjs` は静止画を91回要求する。環境変数 `SOUL_WGC_MEASURE_GPU` を子プロセスだけに設定して、DXGI のローカル・非ローカルの CurrentUsage と Windows の GPU Process Memory カウンターを同じ PID で比較し、停止後に PID が残らないことを確認する。

### 連続取得の計測

```powershell
node apps/soul/agent/scripts/wgc/soak.mjs 900
```

秒数は10の倍数。既定の900秒では最初の450秒間は静止、続く450秒間は500msごとに赤と緑を切り替える。1280×720の合成窓を使い、実際の場の取得処理を通して履歴3枚・500msの定期処理、1秒ごとの OCR 用要求、5秒ごとの発話用要求を重ねる。再現性のため、履歴のタイマーだけは試験側の時計で駆動する。発話用要求は OCR 用要求から500msずらす。各要求が同じ時刻に重なった場合の処理は `check-shared.mjs` で確認する。

- `fireMs` と `ocrMs` は画像を受け取るまでのミリ秒。文字認識、モデルの応答、読み上げは含まない。`frames` は発話に使える枚数ごとの回数で、先頭が0枚、末尾が3枚。`maxAgeMs` は受信時点での実フレームの古さ、`maxLagMs` は予定したタイミングからの最大遅れ。
- ヘルパー1プロセスについて Windows のカウンターを5秒間隔で取り、DXGI の CurrentUsage を各取得時に記録する。Windows の専用メモリの値は、静止窓を再確認するたびに増えても DXGI と一致しないことがある。両方の推移とハンドル数を比べ、終了時の PID 消滅を確認する。この数値だけで GPU ドライバー側の解放や長時間の安定性は判定できない。
- 実測例と条件は [Wave 2 の記録](../../../../../discussion/ai-cohost/implementation/waves/soul-wgc/wave-2.md) も参照する。

### 隔離した Cockpit との結合試験

`apps/soul/agent` のテスト用依存を用意した Windows 環境で、次をリポジトリのルートから実行する。テスト専用 HTTP サーバー、偽の耳・Discord・AI・音声出力を使用し、合成窓だけを撮影する。発話に添えた JPEG と SSE の送信ログ、配信の OCR 入力、最小化復帰、配信停止・VC 退出時のヘルパー終了を確認する。

```powershell
$env:SOUL_WGC_FIXTURE = "1"
try {
  node --test --test-name-pattern="WGC 実機" apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs
} finally {
  Remove-Item Env:SOUL_WGC_FIXTURE
}
```

## 共通セッションの契約

`src/eyes/window-capture-session.mjs` の `createWindowCaptureSession({ onState })` は、1つの場・VC と1つのタイトルを受け持つ。履歴・OCR の開始前に `setSource(venueKey, title, fixed)` を呼ぶ。閉場・退出時は履歴・OCR を停止して `await stop()`。同名でも場や VC を開き直すごとに別のキーを使う。

- 音声と窓を共有する場合は `fixed=true` にして音声の対象が変わるたびに `setAudioTarget(target)`、対象なしなら `setAudioTarget(null)` を呼ぶ。要求の `target` は照合専用で、固定先を変更できない。固定していない場合は初回取得時に同名窓の一意性を確認し、消失後は改めて解決する。
- 履歴と発話は `capture(title, { background, signal })`、OCR は `capture(title, { maxSide: 1474, signal })` を使う。実際に子へ送るまでの要求をまとめ、同じフレームから必要な長辺（1024、1474）を生成する。送信後に追加された要求は次に回す。サービス自身は定期撮影しない。失敗後、背景と OCR の再試行間隔は最低1秒。発話要求は待たずに再試行し、成功時にこの制限を解除する。
- 成功結果の `requestedAtMs` は要求受理時刻、`capturedAtMs` は実フレーム時刻。窓の変更、最小化、リサイズ、終了、対象消失、取得障害で `isCurrent()` が偽になる。履歴は実フレームの時刻が同じ画像を重複して渡さない。
- `status()` と変化時の `onState` は `{ state }` のみ。対象未設定・停止中は `unset`、対象の設定後と復帰・リサイズ後は `waiting`、実際の取得成功後は `capturing`、最小化は `minimized`、対象なし・曖昧は `notFound`、タイムアウト・異常終了・その他の取得失敗は `failed`。場が閉じていて設定だけが残る場合は待機中を示す。HTTP と SSE の snapshot は `windowCapture.stream.state` と `windowCapture.discord.state`、および遅れて届く応答を識別する `windowCaptureRevision` を持つ。

## 低レベルの取得処理

`src/eyes/wgc-capture.mjs` の `createWgcCapture(target)` に `window-target.mjs` の解決済み対象を渡す。プロセスの引数は PID、HWND、プロセス開始時刻（FILETIME）の10進表記のみ。タイトル検索、再解決、世代管理、再試行は呼び出し側が担当する。

- `await camera.capture({ maxSide: 1024, jpegQuality: 75, signal })`。長辺 1〜8192、品質 0〜100。成功時は `jpegBase64, width, height, capturedAtMs, elapsedMs, windowIdentity`、失敗時は `error.kind, error.message` を返す。並列要求は受け付けない。
- 同じヘルパーを使い続け、必要な時だけ縮小と JPEG 化を行う。WGC フレームを最大1枚保持し、更新中は要求後のフレームを待つ。要求時点と最終フレームの受信時点の両方から100ms以上更新がなく、JPEG化の間にも新しいフレームが届かなかった場合のみ、最後の有効なフレームを元の時刻で利用する。無通知の障害と静止は区別しきれないため、10秒以上途絶えた後の要求では再取得して確認する。最小化で取得を停止し、復帰時に同じ対象の取得を再開する。
- 送信済みの要求を中止した時、対象消失、タイムアウト（既定2秒）、通信障害時にはヘルパーを終了する。最小化中の応答は `minimized` で、復帰後も同じヘルパーに要求できる。利用を終えたら `finally` で `await camera.stop()` を呼ぶ。`camera.closed` は子プロセスの終了と標準ストリームのクローズを待つ。
- 標準入力は ASCII の `<長辺> <品質> [第2長辺]\n`。応答は `OK <幅> <高さ> <取得Unixミリ秒> <長さ> [第2幅 第2高さ 第2長さ]\n` に続く各長さ分の JPEG 生バイト、または `ERR <種別> [HRESULT]\n`。応答間に `EVENT paused|resumed|resized|lost|refresh` の通知が入る。一度に1要求だけを送る。親が終了して標準入力が閉じてもヘルパーは終了する。

## 視覚の直感に使う観測

同じ版のヘルパーをビルドして使う。従来の撮影要求と応答の書式はそのまま。観測時だけ要求行の先頭に `S ` または `G ` を追加し、成功時は `OK` の代わりに `GRAY` を返す。JPEG 列の後ろに、同じ窓の同じフレームを 320×180 に面積縮小した白黒 8 ビット画像を行優先で 57,600 バイト追加する。

- 観測単独の `S` はその時点の最新フレームを使う。更新待ちをせず、取得可能な画像がなければ `ERR gap` を返し接続を維持する。静止画の時刻は元のまま。10秒経過時の再取得・対象の検証は通常撮影と共通。
- 通常会話・画像履歴・OCR と同時に来た場合の `G` は通常撮影の新しい画像を待つ。観測用にもその JPEG を使う。送信済みの観測要求に後から来た通常会話・OCR をまとめない。
- `src/eyes/visual-observation.mjs` の `createVisualObservation` に場の `captureForObservation` を渡す。`setSource(venueKey, title)` で開始し、対象解除・終了時は `stop()`。100ms 刻みの `onTick({tick, gray, images, isCurrent})` は欠落で `gray: null`、長い遅延では時刻が飛ぶ。200ms 以上遅れた結果は画像として扱わない。場や撮影世代が変わると古い `isCurrent()` は偽になる。
- 最小化・リサイズ・対象消失などで画像が失効すると `onReset({ keepExperience: true })` で短期の観測と未送信の画像を破棄する。tick は進め続け、復帰後に PID・HWND・プロセス開始時刻を再照合する。別窓になった場合は最初の有効画像を渡す前に `onReset({ keepExperience: false })` で経験も初期化し、tick を 0 に戻す。場の終了や指定先の変更でも経験を初期化する。撮影世代を維持したままの単発欠落・タイマー遅延は、有効な保留画像を失効させない。
- 同じ tick 内で確定した経験の `images.confirm(startTick, retained)` を先に呼び、新しい経験の起点を `images.begin(startTick)` で確保する。判定中と保留中に各最大3枚、1枚につき Base64 で 2,097,152 文字まで。起点が取れなければ別の画像で代用しない。`images.peek()` は `null` または時系列の `{ frames, isCurrent }` を返す。起点が90秒、最後の画像が10秒経過すると失効する。`images.clearPending()` で保留を消費した後も、送信直前に取得済みの `isCurrent()` を再確認する。

```powershell
node --test "apps/soul/agent/src/eyes/*.test.mjs"
```
