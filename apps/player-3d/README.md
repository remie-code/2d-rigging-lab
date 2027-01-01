# Stage3D

Spout2 出力の失敗と GPU 完了待ちの長期化を、Runtime Player の各スロットの `stage3d.log` と同じ場所にある `stage3d-output.log` に追記する。再起動後も残り、128 KiB 到達後の次の追記で `stage3d-output.previous.log` に一世代退避する。プロセスの強制終了などで Unity が検知できない場合は記録されない。

- `step` は失敗箇所、`frames` は登録用の黒画像を除く送信成功数。時刻はオフセット付きのローカル時刻。PID と合わせて OBS ログと照合する。
- `access-mutex` の `wait` は 0x102 が待機期限切れ（設定 67 ms）、0x80 が所有者の終了、0xFFFFFFFF が待機失敗（`win32` 参照）。経過時間は GetTickCount64 による概算。どの受信側が保持していたかは分からない。
- 通常の送信中は GPU が未完了でも送信名と転送中の1枚を保持し、次の描画イベントで再確認する。待機中にアバターが消えたり静止したりする可能性がある。待機中の動きは蓄積せず、次の新規転送には最新の描画を使う。
- `gpuWait=delayed` は約1秒の待機、`recovered` は復帰、`stopped` は停止中の完了、`failed` は異常、`release-unconfirmed` は停止期限内に解放を確認できなかったことを示す。`waitMs` は経過時間、`missed` は記録できなかったイベント数。停止時の解放は2秒で打ち切り、未確認なら正常終了を通知しない。
- `send-texture` は SDK 送信失敗、`gpu-timeout` は起動時の GPU 完了待ちの期限超過。`getData` と `deviceRemoved` はデバイスの異常、`cleanup` は登録解除の結果を調べる手掛かり。未実行の計測値も 0 になるため、まず `step` を確認する。

Unity 2022.3.22f1 の Windows x64 プレイヤー。Mono、Built-in Render Pipeline、D3D11、Linear を使用する。プロジェクトにモデルや制作側のシェーダーは入れず、[共通の形式検査](../../packages/stage3d-format/)をローカル UPM として参照する。

## 手の入力

`ready.supportsHandTracking` が true のセッションは [手の観測 v1](../../discussion/runtime-player/architecture/hand-observation-v1.md) を受け付ける。指の定義がないモデルも腕と手首まで動かせる。既定の顔のみの接続では手の入力を待たない。

- `handInput` は既存の通信ヘッダーと同じ階層に `observation` と `motionMirror` を置く。Stage3D は Win32 QPC の絶対時刻（µs）から撮影時刻を引き、送信側の ageUs より長ければその経過を使う。120 ms 超は描画に使わない。反転は描画側で一度行う。
- 正しいメッセージには描画を待たず `handAck` を返す。replyTo は通信ヘッダーの連番、ack は観測の `{generation,seq}`。失効・逆順でも ACK を返す。手の内容が不正なときはその観測を破棄し、顔と描画は維持する。共通ヘッダーや JSON 自体の破損は既存の IPC 検査で扱う。
- `handStop` は generation を指定し、その世代以下の観測を無効にする。応答はない。新しいモデルのセッションには旧モデルの履歴を引き継がない。

## 自律入力

`ready.supportsAutonomousV1` を確認した親は、認証済みの子へ `autonomousActivate` を送る。各ページは `approval` に実配置の root、speech と neutral の承認済み ID・SHA-256、任意の profileSha256 を持ち、最終ページは `final` を true にする。子は各ページの `autonomousActivated` で有効な ID とモデル能力を返す。最後の応答後はその子で自律入力を使い、顔・手の追跡は反映しない。

- `autonomousEvent` の `event` で owner・generation・sectionIndex と begin/play/end/cancel を渡す。play だけに performanceId・attentionTargetId・clipId を付ける。end 後に残る表情も cancel で解除する。
- `autonomousFrame` の `frame` で frameSeq と口形、待機、視線を送る。各母音の値を Mouth と対応する Ink に等量で適用し、250 ms を超えて更新がなければフレーム値を解放する。両入力とも受信スレッドが描画を待たず Ack を返す。
- 発話演技と待機は顔と注視、身体、指、足の接地、右手と顎の接触を扱う。親からの母音と実時間の瞬きは演技の途中も合成する。基本待機では瞬き、口角、頭の小さな動きと揺れを使う。呼吸を模した周期運動は加えない。
- `neutral` の poseId は持続姿勢の終端を保ち、gestureId はその上に一時仕草の差分を重ねる。選択の変更時は同じ子で単調に増える selectionSeq を使い、単独待機への復帰もこの通番で判別する。再生できた一時仕草だけ描画後に `autonomousGestureStarted` を通知する。発話演技中に届いた仕草や失効した仕草は再開しない。
- 演技・姿勢・仕草の再生中か発話からの復帰中に次の play を受けたときは、同じ clipId でも別の再生として扱い、その時点の姿勢と表情から新しい演技の cueMs に移る。基本待機に戻り切った後は先頭から始める。
- 親は画面を見るときだけ `gaze` に左上原点の x、y、strength（各0〜1）を入れる。子は約160 ms 後に瞳から先に反応させ、顔を遅らせる。演技の gaze.weight が1なら反射を止める。解除は null を送る。`ready.supportsGazeEpoch` が有効なときは画面の切替や解除をまたいだ次の gaze に新しい epoch（非負の安全な整数）を含めると、中間の null が届かなくても古い反応を捨てる。従来の3項目だけでも受信できる。

## ビルドと静的プレビュー

リポジトリ直下から PowerShell で実行する。Unity Editor の場所を変更する場合は `build.ps1 -Editor <Unity.exe のフルパス>` を使う。Unity が同じプロジェクトを開いている間はビルドできない。通常版と隔離版は Visual Studio C++ x64 ビルドツール、Windows SDK、[2D と同じ Spout2 SDK 2.007.017](../runtime-player/native/spout2/README.md) が必要。SDK の場所を環境変数 `SPOUT2_ROOT` または引数 `-SpoutRoot` に指定する。

```powershell
./apps/player-3d/build.ps1
$model = (Resolve-Path 'C:\models\my-avatar\model.stage3d.json').Path
& ./apps/player-3d/local/build/Stage3D.exe -stageModel $model -stageFrame 1620,1080,1280
```

[専用 Exporter の制作手順と登録先の変更](../../packages/stage3d-exporter/README.md)を参照。信頼できる専用 Exporter で書き出した `model.stage3d.json` と隣の `avatar.bundle` を使う。[モデル形式](../../packages/stage3d-format/README.md)の motion.version 1（長髪とネクタイ）と 2（短い毛束や飾りの個別の支点）を読み込める。SHA-256 は取り違えや破損を検出する。配布時は `local/build/` 内の実行ファイルとデータ、DLL、Mono ランタイム、`Spout2-LICENSE.txt` を同じ配置で扱う。

版2の演技比較には下記の Replay ビルドを使う。新規の出力先に空ファイル `prepared` と、モデルと対になる汎用 AnimationClip を `performance` として収録した `review.bundle` を置く。入力試験を tracking に書き、同じ演技から揺れのキーだけを除いた fixed と、通常版と共通の揺れを適用した live を出力する。この検証用クリップは通常版での起動や配布には不要。

- `-stageModel` は manifest の絶対パス。`-stageModelId` と `-stageSha256` を指定すると選択時の値と照合する。
- `-stageFrame 論理幅,出力幅,出力高さ` の既定は `1080,1080,1920`。論理高さは常に 1920。出力は論理枠と同じ縦横比にする。
- `-stageView 倍率,横移動,縦移動` の既定は `1,0,0`。枠の中央から右と下が正の論理量。プレビューでは枠内からの左ドラッグで移動し、ホイールでポインター位置を中心に拡縮する。窓のリサイズは表示だけに反映する。
- 静止画試験では `-batchmode -stageSnapshot <新規PNGの絶対パス> -logFile <ログの絶対パス>` を加える。PNG は透明背景のストレート α。既存画像は上書きしない。`-stageReference` の併用は旧版と比較するための平行投影 1280×1280 に限る。
- 初描画が成功するとログに `[Stage3D] READY` と実際の ID、ハッシュ、画素寸法を出す。失敗は `[Stage3D] FAILED` と理由、終了コード 1。静止画試験は保存後に終了する。単独プレビューでは窓を閉じて終了する。単独起動では通信、送信、演技、設定保存は行わない。

## Stage からの起動

[Player の子プロセス管理](../runtime-player/src/main/stage/three-d/) が起動ごとの `-stagePort`、`-stageSession`、子専用環境変数 `STAGE_TOKEN` を指定する。TCP ループバックで認証後、モデルと配信枠、構図、送信名、窓の表示状態を受け取る。Unity が UDP 入力を直接開くことはない。

初描画後に `ready` を返し、明示的な出力開始要求で送信を開始する。出力中は枠を変更できない。送信を止め、解放の応答を受けてから枠を変更し、改めて開始を要求する。ドラッグとホイールの変更は親へ通知し、親が採用した構図と版を受け取る。窓の × は非表示を通知し、描画と送信を続ける。停止要求と親の切断時は送信を解放して終了する。親から起動した場合も `-batchmode` のときは窓を表示できない。

入力受領は通信スレッド、生存確認の `pong` は描画を行う Unity の主スレッドから応答する。描画やプレビューの致命的な失敗は、送信の解放・解放失敗・2 秒の期限のいずれかを待って親へ通知する。親との接続が切れてから 3 秒たっても終了処理で通信の後片付けを完了できない場合、Windows の実行版は自身のプロセスだけを強制終了する。全スレッドが停止した場合にはこの監視も動かない。

プレビューはフォーカスを移さずに再表示する。Windows から自分のプレビュー窓に届いた `WM_MOUSEWHEEL` の座標と回転量を使い、後でポインターが移動しても回転時の位置を中心に拡縮する。1 目盛りで 1.1 倍、細かい回転はその割合で処理し、枠外の余白では拡縮しない。窓へのハンドラー登録に失敗した場合に限り、Unity のスクロールイベントで拡縮する。

## 隔離試験・演技比較ビルド

| コマンド | 出力先 | 用途 |
|---|---|---|
| `./apps/player-3d/build.ps1 -Isolated` | `local/build-isolated/` | 専用の送信名簿と `RiggingLab-Stage-test-` で始まる送信名を使い、通常の名簿と設定を分ける |
| `./apps/player-3d/build.ps1 -Replay` | `local/build-replay/` | 演技比較の専用入口 `-batchmode -stageMotionReplay <準備済み出力先> -stageModel <manifest>` を有効にする。通信と送信プラグインは使用しない |

Replay ビルド後に `./apps/player-3d/tests/bindings.ps1 -Manifest <manifest>` で初回描画と、顔・手の合成観測から自律入力に切り替える試験を行える。任意の `-Profile <調整JSON>` でモデル別の調整も照合する。指と脚の指定がある場合はメッシュ上の正のウェイトを検査するため、試験では読み取り可能なメッシュを使う。版2の追加表情3役が揃うモデルでは、驚きと苦笑、閉眼・口角・発話との合成も確認する。結果は実行ごとに `local/bindings-*/` に保存する。演技比較用の録画や `review.bundle` は不要。

隔離版の子プロセスだけに `STAGE_TEST_CAPTURE_DIR` で空の試験フォルダーの絶対パスを指定すると、演技の更新を止める。送信開始の成功ごとにプレビューと同じ出力テクスチャーから `sender-1.png`、`sender-2.png` の順で保存する。既存ファイルを上書きしない。Spout2 に渡す際だけ、D3D11 の行順に合わせて同寸の送信専用テクスチャーへ上下反転して転写する。

隔離版で自律演技の更新を観測するときは `STAGE_TEST_CAPTURE_DIR` を外し、`STAGE_TEST_AUTONOMOUS_LOG` に新規 CSV の絶対パスを指定する。親の frameSeq（失効時 −1）、Unix ミリ秒と子の経過ミリ秒、発話・姿勢・仕草の ID、基準からの最大揺れ角度と各シェイプの実ウェイト（0〜100）を記録する。値を読む時点は姿勢適用後・描画命令前。受信側での表示は別途確認する。

CSV は実行中に最大 16 MiB までメモリに保持する。親が `stop` を送り、送信の解放が完了すると、子は指定名に `.partial` を付けた新規ファイルへ一括保存し、閉じてから指定名へ変更して `stopped` を返す。両方とも未使用のパスを指定し、正常終了後に完成した CSV を読む。上限超過や保存失敗では異常終了する。強制終了・切断・失敗時にログがなくても観測件数が0だったとは判断できない。`.partial` は未完了のため集計に使わない。

同じ CSV の playSeq は受理した play の連番（非再生時0）、clipMs は cue を含む演技内の時刻。contact は右手の拘束の重み、footSlipMm は両足首の基準位置からの最大ずれ、wristErrorMm は腕の IK を解いたときの右手首の目標との差。解放中など IK 目標がない場合も0になるため、保持中の誤差は contact と合わせて読む。各 StepDeg は直前の姿勢からの角度変化で、腰・胸・頭はワールド回転、arm は右の上腕・前腕・手首のワールド回転の最大、finger は両手の指の局所回転の最大を記録する。

隔離版の `INPUT` ログは状態と校正の変化、描画で取得した新しい入力の件数、受信から描画命令完了までの最大時間を記録する。GPU の完了時刻や受信機での表示時刻を測る値ではない。

### 描画と送信の間隔

隔離版の起動時に子の環境変数 `STAGE_TEST_FRAME_TIMES` へ既存フォルダー内の絶対パスの接頭辞を渡す。複数の子を区別するため、次のファイル名にプロセス ID が付く。既存のファイルは上書きしない。通常版はこの指定を使用しない。性能計測時は演技を止める `STAGE_TEST_CAPTURE_DIR` を指定しない。

| ファイル | ヘッダーと記録時点 |
|---|---|
| `<接頭辞>.<pid>.render.csv` | `qpcTicks,qpcFrequency,outputActive,pixelWidth,pixelHeight,previewVisible`。Unity の描画命令完了時。送信 Active と窓の表示は 1、その他は 0 |
| `<接頭辞>.<pid>.sender.csv` | `qpcTicks,qpcFrequency,sequence,dropped`。ネイティブ側でモデル画像の転送が成功した時刻、1 始まりの連番と未記録総数。送信を開始した子の終了時にまとめて保存 |
| `<接頭辞>.<pid>.gpu.csv` | `sequence,gpuWaitTicks,renderThreadId`。送信連番ごとの完了待ち時間と完了を確認した描画スレッド。周波数は sender.csv と共通 |
| `<接頭辞>.<pid>.sender.input.csv` | `sequence,sampleSeq`。`STAGE_TEST_INPUT_TRACE=1` のとき、転送開始時の描画に渡した入力番号を記録する。入力がない場合は 0 |

どちらも Windows の `QueryPerformanceCounter` の生のカウントと `QueryPerformanceFrequency` を使う。同じ PC で受信側の QPC と比較できる。経過秒はカウント差を周波数で割る。終了後に読み、未記録や強制終了で欠けたデータは比較に使わない。

## 試験

[発話52本の一覧](../../experiments/chappy-stage3d-motion/catalog/takes.json)を使う CPU 試験は `./apps/player-3d/tests/host/test.ps1 -Catalog` で実行する。全63組と試験中に追加した別名の1本を共通の再生処理に渡し、模擬メッシュで母音・Ink・表情と割り込みを検査する。身体の解は別途 `./apps/player-3d/tests/body/test.ps1 -ExpectedSpeechCount 52` で模擬骨格に適用する。

ビルド時に投影、拡縮、表示領域、不正な枠と構図を検査する。実画像試験には Windows、Python 3、NumPy、Pillow、[専用 Exporter の出力](../../experiments/player-stage-phase3/export/) と [Wave 0 の rest.png](../../experiments/player-stage-phase3/unity/) が必要。GPU を使う試験は一つずつ実行する。

```powershell
./apps/player-3d/tests/host/test.ps1
./apps/player-3d/tests/host/wheel.ps1
./apps/player-3d/tests/transport/test.ps1
./apps/player-3d/build.ps1 -Isolated
python -B apps/player-3d/tests/static.py --isolated
node --experimental-transform-types apps/player-3d/tests/sender.mjs
node --experimental-transform-types apps/player-3d/tests/preview-session.mjs
./apps/player-3d/tests/clean-build.ps1 -Isolated -Model $model
```

初めの 3 件は CPU で [制御の応答順・失敗時の処理とホイール入力](tests/host/) と [ローカル通信](tests/transport/) を検査する。静止画試験はビルド済みの隔離版を使い、実行ごとに `apps/player-3d/local/static-*/` に証跡を作る。最後の試験はソースだけを `tmp/` の新規作業先に複製して再構築し、外部モデルを読む。通常版を検査するときはそれぞれ `--isolated` と `-Isolated` を省く。

2 本の Node 試験は Node 24、[隔離版の 2D 検査ヘルパー](../runtime-player/native/spout2/README.md)、[隔離版の 3D プラグイン](native/README.md) が必要。起動前に製品名と各バイナリーの隔離用名簿を調べ、ヘルパーと DLL がそれぞれ `out/obj-isolated/` と `local/native-isolated/` のビルド結果と一致することを確認する。毎回新しい試験名を使う。`sender.mjs` は非表示で起動したプレイヤーの初期状態、開始後の実名・寸法・DXGI 形式、停止後と終了後の送信名解放を確認する。

`preview-session.mjs` には PowerShell 7 とデスクトップが必要。今回起動した隔離版の窓に限り [窓操作ツール](tests/preview/) でドラッグとホイールのメッセージを送り、親の応答待ち中の追加操作と、応答後に届く最新の構図を検査する。実カーソルの移動やグローバル入力は行わない。非表示中の合成入力の到達も検査し、編集後・非表示・再表示・再起動の画像を比較する。構図は試験プロセスのメモリーで引き継ぐ。証跡は `local/preview-*/` に保存する。

実際の受信画像や窓の非表示と再表示、録測入力による追跡の確認には [Stage 結合試験](../../experiments/player-stage-phase3/stage/w2.mjs) の `--static` と `--tracking` を使う。
