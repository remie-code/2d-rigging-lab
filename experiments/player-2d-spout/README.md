# 2D Player の Spout2 送受信実験

Stage Phase 2 の製品経路を試す場合は [送信ヘルパーのビルドと隔離試験](../../apps/runtime-player/native/spout2/README.md) を参照。統合試験に続く「高速化後の再計測」以降は試作用の送信経路を使う。

## Stage Phase 2 Wave 3　統合済みの出力を切り替える

Windows x64 で [隔離版のヘルパー、probe、watch](../../apps/runtime-player/native/spout2/README.md#隔離試験) と Runtime Player の統合ビルドを先に用意する。配信や他の GPU 試験と重ねない。リポジトリ直下から次を実行する。1 行目は CPU のみ、2 行目は Electron と GPU を使う。

```powershell
node --test experiments/player-2d-spout/stage-guards.test.mjs
node experiments/player-2d-spout/stage-run.mjs
```

[準備処理](stage-setup.mjs)は新しい `out/stage-*/` に `apps/runtime-player/out/`、package.json、r2242 の Runtime Export を複製する。コピー先の開発用ヘルパーの位置に**隔離版だけ**を置く。通常の配布ビルドや実ユーザーの設定は使わない。専用の appData、profile、ランダムな `--profile=test-<UUID>`、`--role=trackingHost` で起動し、[試験用 main](stage-launch.mjs)が複製した main.js を読み込む。窓は非表示。フォルダ選択ダイアログはモデルのコピーを返す。UDP ソケット作成を拒否し、送信プロセスのパス、名前、寸法、実行ファイルのハッシュ、Spout2 登録表とアクティブ選択の専用名を照合する。

[各回の操作](stage-main.mjs)は Control の公開 API で登録・選択、状態取得、構図変更を行い、出力の切替と再試行には Overview の実ボタンを使う。初期値の Browser 単独から両方 ON、Spout2 単独、両方 OFF、Browser 単独の順に保存して Control を閉じ、計 5 回起動する。毎回の終了後に送信元の不在と優先ポートの再利用を確認する。

- Browser Source はループバックの認証付きと未認証の応答、非表示の Chromium クライアントの実接続と WebGL 描画、停止後の接続数、ポート競合時の一時 URL と解消後の元 URL を検査する。
- Spout2 は専用名を先に占有してエラー後の再試行と Browser 継続を確認する。Browser 接続を保ったままプレビューを閉じ、構図を右に 60 px 動かして戻し、[別プロセスで受信](stage-probe.mjs)した不透明画素の重心を比較する。ポート競合中と Browser 停止中にも同じ送信プロセスから受信する。
- 結果は `stage.json` に実行ファイルとビルドの SHA-256、`trial-0.json` から `trial-4.json` に各状態と受信記録、`results.json` に復元・保存と終了後の検査、`*.rgba` に受信画像を残す。5 回分の完了を確認する。試験ディレクトリは Git 管理外で、モデルや試験用の接続情報も含む。

2026-12-18 の `stage-YCrgwP` は 5 回とも成功。接続中、構図を戻した後、再起動後、ポート競合中、Spout2 単独の標準姿勢 6 枚は Wave 2 の独立受信画像と一致した。移動時の 1 枚は不透明画素の重心が x=563.195 から 623.195 に変化。保存済みの基準画像を右へ 60 px ずらした画像と、構図変更で再描画して受信した画像を比較すると、不透明な 3 画素の RGB に最大 3 の差があり、α は一致した。再描画から転送までを含む比較で、差の発生箇所は特定していない。すべて DXGI 28、frame 0 の静止画で、連続送信の実効 fps や OBS での合成は測っていない。

## Stage Phase 2　高速化後の再計測

通常の Spout2 アプリの送信元一覧・アクティブ選択に触れずに計測するときは、下記の[隔離版](native/README.md)を使う。GPU は同じ実機を使うため配信中を避ける。外部 SDK とモデルの参照先、依存関係は後述の Wave 1 と同じ。

```powershell
node --test experiments/player-2d-spout/*.test.mjs
.\experiments\player-2d-spout\native\build-watch.ps1 -Isolated -SyncSender
.\experiments\player-2d-spout\native\build-watch.ps1 -Isolated
node experiments/player-2d-spout/run.mjs bench 60 1080 2 sync --isolated
node experiments/player-2d-spout/run.mjs soak 60 1080 2 sync 60 --isolated
node experiments/player-2d-spout/run.mjs probe --isolated
node experiments/player-2d-spout/run.mjs bench 60 1080 2 sync --isolated --compare-readback
```

`--isolated` は同期版を使う。試験ごとに `RiggingLab-Phase2-<乱数>` を生成し、動画では末尾に `-A` または `-B` を付ける。受信も専用の実行ファイルで行う。実際の OBS の送信元検索や合成、表示遅延は測れない。静止画の `probe` は乗算済み RGBA8 の転送と全画素の一致を確認する。OBS 向けのストレートαへの変換はこの試験には含めない。

毎回新しい `out/<mode>-<識別子>/` に Vite でビルドする。[Phase 1.5 の検証処理](../runtime-core-performance/player/core-source.mjs)で Git の比較元から変わった Runtime Core の現行ソースを読み込み、実際に組み込んだ箇所とハッシュを `build.json` に残す。再計測では `core.changes` の 5 ファイルすべての `renderedBy` に `preload` が含まれ、`candidateSha256` と `selectedSha256` が一致することを確認する。比較元のコミットが Git に必要。検証処理が対象外とする変更やビルド中の変更があれば起動前に停止する。

`--compare-readback` は短期試験を通常描画 → 実送信 → 読み戻しのみ → 読み戻しのみ → 実送信 → 通常描画の順に変更する。各 6 秒、先頭の準備 2 秒を除く。`readback` は全描画で `readPixels` と上下反転まで行い、画像 IPC、パイプ、送受信を省く。画像の読み戻し漏れや送信の混入を集計時に検査する。ここで得た fps は送信性能を表さない。実送信との差には画像 IPC のほか、送受信プロセスの負荷も含まれる。

### 2026-12-18 の隔離試験

`bench-u6gSSr` では通常描画が 12 秒で 608 枚（50.67 fps）、実送信が 12 秒で 388 枚（32.33 fps）。`soak-wdbxDa` では通常描画が 8 秒で 408 枚（51.00 fps）、実送信が 60 秒で 1,969 枚（32.82 fps）。両試験の単独送信では描画後の破棄、送信後の欠番、両端不一致は各 0。連続送信では 3,600 枠のうち 1,631 枠を描画前に飛ばした。静止画の `probe-wOgBUF` では送受信の全 2,073,600 画素が一致し、半透明は 19,740 画素、うち髪先の領域に 869 画素あった。

追加比較 `bench-9KSPtX` は各条件を 12 秒ずつ集計した。実送信は 400 枚すべての両端が一致した。各処理時間は対象フレームの平均。IPC の応答待ちには次の描画と重なる時間がある。

| 条件 | 描画枚数 | 実効 fps | 姿勢評価 ms | 読み戻し・反転 ms | 画像 IPC 呼出 ms | 画像 IPC 往復 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 通常描画 | 664 | 55.33 | 11.91 | — | — | — |
| 読み戻しのみ | 609 | 50.75 | 12.37 | 4.73 | — | — |
| 実送信 | 400 | 33.33 | 14.98 | 5.21 | 6.68 | 37.11 |

## Wave 1　r2242 の透過画像を Spout2 で受け取る

現行 Runtime Player の Electron、Runtime Export ローダー、Stage の WebGL2 描画を使い、標準姿勢の全身を独立した受信プロセスで確認する。送信名は `RiggingLab-W1-Remie2D`。OBS、Player 本体、顔入力サーバーは起動せず、既存設定や UDP 49983 を使わない。

**配信中の実行は避ける。** Spout2 では新規登録時にアクティブな送信元が切り替わる。以前の選択に戻す処理との間に、アクティブな送信元を追従する別アプリの映像が一時的に変わり得る。[送信名と受信機の制約](native/README.md) も参照。

## 再現する

Windows x64 の同じデスクトップで実行する。リポジトリの依存関係をインストール済みの環境で、`apps/runtime-player` の Electron と Vite、`apps/authoring-host` の pngjs を使う。検証時の Node.js は 24.19.0。モデルは [main.mjs](main.mjs) で `C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export` を参照する。別の場所ではここを変更する。revision が 2242 以外なら中止する。

リポジトリ直下から PowerShell で実行する。最初の 2 行は Spout2 がなくても試せる。ビルドには Visual Studio の C++ ツール、Windows SDK、外部の Spout2 ソースが必要。[既定の参照先と変更方法](native/README.md) を確認する。

```powershell
node --test experiments/player-2d-spout/pixels.test.mjs
node experiments/player-2d-spout/run.mjs local
.\experiments\player-2d-spout\native\build.ps1
node experiments/player-2d-spout/native/smoke.mjs
node experiments/player-2d-spout/run.mjs probe
```

`local` は描画のみ、`probe` は描画から独立受信まで行う。出力先は毎回異なる `out/<mode>-<識別子>/`。実行開始時に絶対パスを表示する。ビルド、Electron 用プロファイル、実測データ、画像は Git 管理外。

| 出力 | 確認内容 |
| --- | --- |
| `render.json` | モデル、GPU、WebGL 属性、Stage の診断、送受信名と寸法、送信回数 |
| `stage.rgba` / `received.rgba` | 左上から行順、行末の余白なし、乗算済みアルファの RGBA8 |
| `report.json` | SHA-256、透明・半透明・不透明の画素数、異なる画素数、各チャンネルの最大絶対差 |
| `stage-*.png` / `received-*.png` | 透過、白背景、黒背景、白黒それぞれの左側の髪先を 4 倍に拡大した画像 |

## 測定方法

[loadRuntimeExportDirectory](../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts) で読み込み、非表示の独立ウィンドウで [createStaticStageCanvasRenderer](../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts) を使う。画面倍率は 1 に固定。保存済みの表示位置やライブ入力を適用せず、`setPayload` の同期描画と同じタスク内で `gl.readPixels` を実行する。WebGL の原点に合わせて行順を一度反転する。

Electron のメインプロセスは受け取ったバイト列を保存し、同じ内容をパイプ経由で [native の送信プロセス](native/probe.cpp) に 50 ms 間隔で繰り返し渡す。書き込み待ちの間は飛ばす。送信名と寸法を確認してから別の受信プロセスを起動し、指定した送信元の D3D11 テクスチャを 1 枚読み出す。受信側には比較元の画像を渡さない。

比較は PNG 変換前の全画素を対象にする。送受信の差、透明・不透明・髪先の半透明の欠落、送信前の RGB がアルファを超える画素を検出した場合は失敗する。[画像処理](pixels.mjs) は黒背景では乗算済み RGB をそのまま使い、白背景では各色に `255 - alpha` を加える。透過 PNG だけは非乗算の色に戻す。髪先は左上を原点とする x=216、y=1030、幅 138、高さ 100 の固定領域を最近傍で拡大する。

## 2026-12-18 の実測

- Electron 42.4.1、Chromium 148.0.7778.265、WebGL2、ANGLE / NVIDIA GeForce RTX 4070 SUPER / Direct3D 11。alpha、premultipliedAlpha、antialias は有効、preserveDrawingBuffer は無効。Spout2 は DXGI 28 (R8G8B8A8_UNORM)。
- 1080 × 1920 の 2,073,600 画素で差は RGBA とも 0。透明 1,614,381、半透明 19,740、不透明 439,479、髪先の矩形内に半透明 869。白黒の背景で髪の細い先端まで残り、伝送による縁や欠けは見られなかった。2 回の実行で送受信 RAW の SHA-256 はすべて `1cdfec67ae2d482d8beb16a854a732827cd420b0ec0732179bb24af98371d4f2`。他の GPU や版との一致は判定条件に含めない。
- Stage がパッケージハッシュ欠落に伴う ID と revision での照合、左右のまつ毛のキー範囲への丸めを報告した。診断は `render.json` に保存し、モデルには手を加えていない。
- 送信処理は 10 回、受信は静止画 1 枚。SDK のフレームカウンタは 0 で、接続から 100 ms 以上経過したスナップショットを取得した。更新頻度、遅延、負荷、再接続、実際の OBS での合成は未確認。

## 現行 Player と同時に使う場合の条件

[Stage Window](../../apps/runtime-player/src/stage/stage-window-app.tsx) と [Browser Source](../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts) はそれぞれ WebGL2 コンテキストで同じ描画処理を動かす。ブラウザ側は Player の [ローカル URL](../../apps/runtime-player/src/main/broadcast-source/browser-source-url.ts) にトークン付きで接続し、モデル、テクスチャ、パラメータなどを受け取って描画する。

[main](../../apps/runtime-player/src/main/runtime-player-main.ts) はブラウザ接続数が 1 以上になるとローカル Stage のライブフレームをクリアし、以後のローカル配送を休止する。ブラウザへの配送は継続する。全切断から [既定の 2 秒](../../apps/runtime-player/src/main/broadcast-source/local-preview-live-render-suspension.ts) が経過すると最新フレームで復帰する。したがって既存 Stage Window の画素をそのまま読む方式ではブラウザ接続中に動きが止まり得る。今回の専用描画にはこの休止制御を接続していない。ここでの稼働条件は現行コードの調査結果で、OBS との同時運用試験は行っていない。

## Wave 2　動く r2242 の負荷、通知遅延、再接続を調べる

2026-12-18、配信停止確認後に実測した。r2242 の標準姿勢から一定の入力で動かし、配信できる画像の更新数と各処理の時間を分けて測った。本人の動き、実際の OBS 合成、2 つの本番 Player を同時に動かす試験は行っていない。

### 実機を使わずに確認する

```powershell
node --test experiments/player-2d-spout/*.test.mjs
```

合成画像によるアルファ合成・差分、送信元と世代を識別するマーカー、書き込み待ちが続く場合の破棄、欠落・逆順・重複と異常マーカーの分類、再接続と CPU 秒の集計を検査する。Electron、Spout2、GPU は起動しない。

### 実機での手順

Wave 1 と同じ前提で、初回は下記の最初の 2 行で [継続受信機と GPU の書き込み完了を待つ送信版](native/README.md) を準備する。次の 2 行は短期と長期の独立した試験。実行時は配信や他の GPU 負荷の有無を記録する。送信元の一時切替の注意は Wave 1 と同じ。

```powershell
.\experiments\player-2d-spout\native\build-watch.ps1
.\experiments\player-2d-spout\native\build-watch.ps1 -SyncSender
node experiments/player-2d-spout/run.mjs bench 60 1080 2 sync
node experiments/player-2d-spout/run.mjs soak 60 1080 2 sync
```

- 1080 × 1920、目標 60 fps。Electron の非表示ウィンドウで `offscreen: true`、`backgroundThrottling: false`、`setFrameRate(60)` を使用する。各区間で標準姿勢から始める。[描画処理](bench-preload.mjs) は実時間に合わせて顔の X/Z、体の X、口の開きを周期的に変え、現行 Stage のライブ入力 API に渡す。毎回の描画回数とライブ評価回数の増加を確認する。顔入力は使わない。
- 短期の順序は送信なし、送信あり、送信あり、送信なし、A と B の同時送信。各区間は先頭 2 秒を準備、続く 6 秒分の入力を計測対象にする。長期は送信なし 8 秒、送信あり 180 秒で各区間前に同じく準備 2 秒を取る。遅れた入力は飛ばし、一度にまとめて描画しない。送信なしは描画まで、送信ありでは描画直後に読み戻し、行反転、IPC、パイプ書き込みを行う。未完了の画像 IPC が上限に達したら次の画像を読み戻さず、パイプの書き込み待ちではそのフレームを捨てる。
- [送受信処理](bench-main.mjs) は `RiggingLab-W2-Remie2D-A` と末尾が `B` の別名を使う。最終区間は同じ描画を 2 プロセスに分け、送信元ごとに異なるマーカーを付ける。計測開始約 2 秒後に A を EOF で終了し、終了を待って 1 秒後に同名で再起動する。受信機と B は継続する。2 つの独立した Player 全体の描画負荷は測れない。
- `bench` / `soak` の後は目標 fps (30 / 60)、幅 (1080 / 720)、画像 IPC の上限 (1 / 2)、送信版 (`default` / `sync`)。省略時は `60 1080 2 default`。縦横比は固定。2 送信元の区間は短期の 60 fps、幅 1080 のときだけ行う。
- 長期のみ最後に送信の計測秒数を追加できる（60 または 180、既定 180）。`node experiments/player-2d-spout/run.mjs soak 60 1080 2 sync 60` は 60 秒の送信のうち 15 秒以上 45 秒未満の入力についても `legs[1].channels[0].middle30s` に集計する。他のプロセスと突合する際は main が受けた開始通知の UTC を基準とする概算時刻を参照する。

### 結果の読み方

`out/bench-<識別子>/` または `out/soak-<識別子>/` に設定の `config.json`、区間順の `leg-0.json` 以降、[集計](bench-report.mjs) の `summary.json` を保存する。最初の送信区間の準備中に約 0.5 秒と 1.5 秒で保存する `pose-*.png` も確認する。マーカーを付ける前の 2 枚から両端 8 画素ずつをさらに除外して `motion` の差を取る。

| 項目 | 集計範囲と制約 |
| --- | --- |
| `rendered`, `fps`, `skippedSlots` | 対象の入力のうち描画を完了した数、設定した計測秒数で割った値、目標コマ数との差。最終描画は境界を越え得る。実際の経過時間は `elapsedMs` |
| `cpu` | Electron の main で開始・終了通知を受けた間の実時間と CPU 秒。main は process.cpuUsage、各プロセスは app.getAppMetrics の累積 CPU 秒の差。値を得られない場合は null。GPU プロセスの CPU 時間と GPU 使用率は別。外部の送信・受信プロセスの CPU 負荷は含まない |
| `stageMs`, `readMs`, `enqueueMs` | Stage のライブ評価と描画指示、WebGL 読み戻しと行反転、画像 IPC 呼び出しが Promise を返すまで。それぞれの分布で p50 と p95 は昇順の ceil(n × 分位) 番目 |
| `stageCounts`, `evaluateMs`, `poseMs`, `drawMs` | 計測区間の Stage カウンター増分、描画入力の評価時間、そのうち姿勢評価の時間、描画指示時間。GPU 処理完了までの時間は含まない |
| `ipcRoundTripMs`, `queuedToMainMs`, `mainMs` | renderer の単調時計で IPC 呼び出しから応答処理まで。renderer 呼び出しから main 到達までは同一 PC の Date.now() の差による概算。main 内の処理時間は main の単調時計 |
| `ipcBusy`, `busy`, `paused`, `missing` | IPC が処理中、送信パイプが処理中、意図した再起動中、送信処理済みだが観測されなかった入力番号。欠番には受信側のポーリングによる取りこぼしも含む |
| `writeToNoticeMs`, `noticeIntervalMs` | main の同じ単調時計で、パイプ書き込み直前から watch の通知行を読んだ瞬間までと、通知の間隔。約 3 ms のポーリング待ち、IPC とは別の標準出力の転送、main の処理待ちを含む。描画、WebGL 読み戻し、画像 IPC、OBS の表示は含まない |
| `faults`, `splitMeasured` | 準備中を含む通知全体で、全ゼロの初期化候補、両端不一致、送信記録にない値、逆順、再出現、名前や寸法の不一致。`splitMeasured` は先頭が計測区間の送信と照合できた不一致通知数。watch は連続する同一マーカーを抑制する。中央だけの乱れは検出できない |
| `windows` | 長期の 30 秒区間ごとに入力番号で分類した描画、送信、受信、各種欠落、時間の分布。境界をまたぐ通知間隔は全体の `noticeIntervalMs` で確認する |
| `restart` | A の各世代の観測数、最後と最初の通知間隔、意図した停止時間、再起動後初回書き込みから最初の新世代通知まで、A 停止中の B の通知数。生ログの受信機 PID、送信機 PID、接続番号と合わせて確認する |

計測の成立と実用性は分けて判断する。終了コードが 0 でも、負荷差、遅延の分布、取りこぼしや異常通知を確認する。

### 短期試験の結果と条件を変えた理由

2026-12-18、Wave 1 と同じ GPU、Electron、r2242 を使用した。以下の識別子はローカルの `out/` 以下。非表示で `backgroundThrottling: false` だけでは requestAnimationFrame の間隔が約 1 秒になった（`bench-aa6ygj`）。以降はオフスクリーン描画を有効にした。実際の可視ウィンドウと同じ負荷とは限らない。

| 送信版、画像 IPC の上限 | 送信なしの描画 fps | 単独送信中の描画 fps | 単独で送信した枚数 → 有効な受信枚数 | 計測中の両端不一致通知 |
| --- | --- | --- | --- | --- |
| 通常、1 枚 (`bench-GMReGt`) | 16.00 / 21.33 | 15.50 / 16.00 | 46 → 46 / 48 → 48 | 28 / 28 |
| 通常、2 枚 (`bench-T65nWw`) | 19.50 / 20.17 | 16.17 / 14.83 | 97 → 97 / 89 → 89 | 60 / 45 |
| 同期、2 枚 (`bench-lq6PyQ`) | 20.17 / 21.83 | 16.67 / 16.67 | 100 → 100 / 100 → 100 | 0 / 0 |

- 上限 1 枚では応答処理待ちで単独の 2 区間に 47 / 48 枚を読み戻し前に除外した。上限 2 枚ではこの除外が 0 枚。同期版の IPC 呼び出しから main 到達の中央値は両区間とも約 11 ms、main の処理は 1.23 / 1.20 ms、renderer が応答を処理するまでの往復は 62.6 / 64.9 ms。次の描画時点で未処理だった 200 件すべてで、前回の main 側処理はすでに終了していた。往復時間には renderer の次の姿勢評価を待つ時間が含まれ得る。
- 通常版は先頭が次の入力、末尾が前の入力の組を観測し、その後両端が揃った。両端が揃った通知だけを有効受信に数えた。同期版は読み戻しと行反転に平均 5.30 / 5.16 ms、画像 IPC 呼び出しに 5.48 / 5.52 ms。パイプ書き込みから受信通知の p50 は 5.56 / 5.49 ms、p95 は 17.22 / 16.50 ms。各 6 秒の Electron CPU 秒は送信なし 7.69 / 7.96、単独送信 9.07 / 9.34。複数プロセス分を合計している。
- 同期版で送信元を 2 つにした区間は A の受信機を維持し、再起動前 35 枚、再起動後 49 枚を観測。意図した停止中に 19 枚、パイプ待ちで 2 枚を送信前に除外した。A の停止は 1,012 ms、再起動後最初の書き込みから受信まで 266 ms、前後の有効通知の間隔は 1,412 ms。B は全 105 枚を受信し、A 停止中も 17 枚を観測。両端不一致、混入、逆順は両方 0 件。通常版の上限 2 枚では A の送信後に 1 枚を観測できなかった。
- 同期版の準備中 2 枚でマーカー領域を除く 323,817 画素に差があった。全 5 区間の計測対象 557 枚で、コンパイル済み評価と描画の回数はともに 557。再コンパイル、一時インスタンス生成、公開スナップショットの生成は各 0。各区間の平均姿勢評価は 43.55～47.43 ms、描画指示は 1.45～1.56 ms。送信なしでも目標 60 fps には届かない。

### 180 秒の連続送信

2026-12-18 の `soak-0PcR6A`。同期版、IPC 上限 2 枚、1080 × 1920。送信なし 8 秒で 161 枚（20.13 fps）、送信あり 180 秒で 3,047 枚（16.93 fps）を描画した。目標の 10,800 コマのうち 7,753 コマは描画開始前に飛ばした。描画した画像はすべて送信し、それぞれに両端が揃った受信通知があった。IPC・パイプ待ちでの破棄、送信後の欠番、逆順、重複通知、別名混入は各 0。

**両端が一時的に異なる通知も 1 件あった。** 計測開始 79.796 秒後に先頭の入力番号が 4907、末尾が 4904 で、次の観測では両端が 4907 になった（`leg-1.json` の `channels[0].events[1368]` とその次、通知間隔 17.43 ms）。中央を含む画像全体の乱れや、実際に視聴者が見た時間はこの観測では分からない。

| 送信開始後 | 送信・有効受信枚数 | 書き込みから受信通知 p50 / p95 (ms) | 通知間隔の最大値 (ms) |
| --- | ---: | ---: | ---: |
| 0～30 秒 | 501 | 9.38 / 21.57 | 83.04 |
| 30～60 秒 | 507 | 11.13 / 22.39 | 95.69 |
| 60～90 秒 | 505 | 13.00 / 21.87 | 87.00 |
| 90～120 秒 | 509 | 7.65 / 21.27 | 92.17 |
| 120～150 秒 | 510 | 12.24 / 21.46 | 86.06 |
| 150～180 秒 | 515 | 9.65 / 21.36 | 94.80 |
| 全体 | 3,047 | 10.63 / 21.63 | 95.69 |

送信なし・ありの順で Electron CPU 秒は 10.451 / 8 秒、276.352 / 180 秒。[外部監視](native/README.md) の `native/out/monitor-20261218-044159-626-49844.jsonl` では、各計測区間内の UTC 受取時刻で抽出した GPU 全体の使用率は平均 26.57%（7 点）と 33.82%（178 点）。エンコーダーは全点 0%。観測時間が異なり、他アプリの GPU 使用も含むため、この差を送信単独の GPU 負荷とはみなせない。

### WebGL や IPC を通さずに姿勢評価を調べる

保存済みの最初の送信なし区間から準備を含めた入力番号と時間差を取り、同じ [入力値](motion.mjs) で [Stage の評価関数](profile-input.mjs) を Node.js 上で呼ぶ。最初に標準姿勢を作り、評価キャッシュとモデルインスタンスを使い続ける。以下のパスの末尾を実行済みの出力先に合わせる。

```powershell
node experiments/player-2d-spout/profile.mjs experiments/player-2d-spout/out/bench-T65nWw
node experiments/player-2d-spout/profile.mjs experiments/player-2d-spout/out/bench-T65nWw deep
```

`node-profile.json` の 117 枚は Node.js 24.19.0 で平均姿勢評価 66.48 ms。毎回コンパイル済み経路を使った。`node-deep.json` の詳細計測では Runtime Core 平均 73.27 ms のうちデフォーマ階層が 67.91 ms。その内側のワープ頂点変換が 41.54 ms、回転頂点変換が 4.72 ms。内訳は親項目に含まれる。実験用の非表示ウィンドウや WebGL を外しても姿勢評価に時間がかかる。Node.js は Unity ビルドと別名の OBS アルファ検証が並行する時間帯に計測した。詳細計測自身の負荷もあり、環境間の差をそのまま速度差とはみなせない。
