# 同じ Spout2 受信機で 2D → 3D → 2D を観測する

[Stage 実行側](../../stage/w4-dual.mjs) が専用名 `RiggingLab-Stage-test-<UUID v4>` ごとに [常駐受信機](native/monitor.cpp) を1つずつ起動する。2D・3D の切替中もホストの受信プロセスと Direct3D 11 デバイスを維持し、同時に別の受信プロセスで相方の2Dを監視する。ホストの Player 自体を終了して再起動する試行では再起動後の受信機も別に作る。各受信機が参照するのは指定名の共有情報だけ。通常の Player・配信・OBS・UDP 入力・SDK のレジストリ設定は操作しない。

## 準備と CPU 試験

Windows x64、Visual Studio 2022 C++、Windows SDK、Spout2 2.007.017、Node 24 を使用。リポジトリ直下の PowerShell から実行する。[ビルド手順](native/build.ps1) は [従来の隔離受信機](../../../player-2d-spout/native/build-watch.ps1) と同じく SDK の `SpoutSenderNames.cpp` を Git 対象外の `local/build/` に複製し、専用名簿 `RiggingLabPhase2SenderList` と専用アクティブ選択 `RiggingLabPhase2Active` のみを使用する。SDK 原本は書き換えない。ビルド済みの試験中は再ビルドしない。

送信情報の読取りにも独立した mutex がある。`SpoutSharedMemory.cpp` は LF 正規化した SHA-256 と置換箇所が1件であることを照合してから、2D ヘルパーと同じ修正を施した私有コピーをリンクする。所有者の異常終了を検知した場合は取得した mutex を返し、その読取りを破棄する。

```powershell
./experiments/player-stage-phase3/frame/w4/native/build.ps1 -SpoutRoot $sdk
./experiments/player-stage-phase3/frame/w4/local/build/monitor-isolated.exe --test-rows
node --check experiments/player-stage-phase3/frame/w4/monitor.mjs
node --test experiments/player-stage-phase3/frame/w4/check.test.mjs
```

`$sdk` には外部 SDK ディレクトリの絶対パスを指定する。先頭のビルドは既存の照合済み実行ファイルがあれば省略できる。再ビルドで SHA-256 が変わる場合は、ソース差分、SDK 複製の共有名と出力先を確認してから [monitor.mjs](monitor.mjs) の `sha256` を表示された値の小文字へ更新する。実行直前にも実体パス、SHA-256、通常名簿文字列の不在と専用名簿文字列の存在を照合する。`--test-rows` はデバイスを起動せず行の余白と座標を検査する。実画像の検算には W3 の `../receiver/local/run-GROpMI/shot-before.rgba`、`shot-unity.rgba` が必要で、[既知のハッシュ](check.mjs) を照合する。

## 実行と検算

GPU での実行は Stage 担当の専用枠で行う。隔離した配布フォルダー名を `player-XXXXXX` に指定し、[Stage の実行手順](../../stage/w4-dual.mjs) に沿って Chappy の検査済みコピーとモデルを用意する。Node の起動時にレジストリのフレームカウントは変更しない。

```powershell
node experiments/player-stage-phase3/stage/w4-dual.mjs player-XXXXXX --run
node experiments/player-stage-phase3/frame/w4/recheck.mjs run-HOST run-PARTNER run-RESTARTED
```

2行目は GPU を使わない。Stage の `events.jsonl` の `monitor` 行から `host`、`partner`、`restarted` の各 `directory` をこの順に渡す。各フォルダーは `frame/w4/local/run-*/` にあり、受信機名・PID・ハッシュは `monitor.json`、観測ログは `monitor.jsonl`、全成功ポーリングは `polls.csv`、全画素の証跡は上から下へのストレート RGBA8 の `image-N.rgba`。ブラウザー側と CPU 検算のファイルも同じ実行フォルダーに置く。

- `await startMonitor({name, width, height, record})` は起動完了後に `directory` と `pid` を返す。W4 は1080×1920固定で、実際に開いたテクスチャの寸法と DXGI 28 を検査する。名前は SDK の既定選択を使わず、要求名で開いた共有情報を毎回確認する。
- `mark(label)` はクリック直前の同期フック。Stage の記録には Node の `performance.now()` を含め、受信ログには受信機が指示を処理した時刻を残す。両者にはパイプやポーリング待ちの差がある。`await capture(label)` は次のロック成功時に全画素を記録する。ラベルは英数字始まり、続きは英数字・ハイフン・アンダースコア、64文字以内、各実行で一意。`ready` は予約語。
- `await expectAbsent(label)` と `absent` 行が示すのは指定名のマッピングの不在だけ。マッピングの読込失敗・ロック失敗は不在とみなさない。名簿からの解放は Stage の `inspect` の不在記録と併せて判定する。マッピング消失やハンドル変更時は共有テクスチャ、アクセス用 mutex と旧サンプルを手放す。新しい接続ごとに `connection` を増やす。最後に `await stop()` を必ず呼ぶ。標準入力切断でも受信を終了する。

## 記録の読み方

- およそ3 ms の待機を挟み、送信側と同じ名前の mutex を取った直後に QPC を記録する。所有者が異常終了した場合は取得済みの所有権を返し、その観測を破棄する。通常は横16×縦24の各セル中央の画素を採るために24行だけコピーする。初回を含む各接続の最初の3回の変化と `capture` 時は全面もコピーする。GPU からのコピー完了はロック中に Map で確認し、ファイル出力は解放後に行う。
- 各 `frame` に `sample` として16×24画素の RGBA を上から横順の16進数で記録する。変化時、明示取得時、変化がなくても約100 ms ごとに行を出す。`zero` はサンプル全点が透明黒の意味で、全面保存時は全画素でも検算する。サンプル外だけの変化やポーリング間で終わる表示は検出できない。
- [切替検算](check-monitor.mjs) はホスト画像と W3 基準、髪の縁と白黒合成、相方の継続、同一接続への旧像混入を調べる。旧画像の最後の観測から新画像の最初の観測、最初の不在または透明黒から新画像まで、切替マーク後の旧像継続と新像までの各時間を区別する。OBS での表示時間は測っていない。
- W5 の `polls.csv` は `qpcTicks,qpcFrequency,connection,frame`。時刻は成功した各取得の mutex 獲得直後。SDK の `frame` が0の場合もある。取得回数や画像変化数を fps として扱わない。同じ PC の同じ送信世代・周波数で、各取得の直前に GPU 転送完了した送信時刻と対応づけ、同じ送信を複数回観測したら最初の取得だけを数える。送信記録に欠落がある場合は対応づけを不合格にする。
