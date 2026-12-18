# 振り子版の Spout2 送信計測

[振り子版](PENDULUM.md) と同じモデル、姿勢・表情・髪・ネクタイの制御、上半身のカメラ、720×840 の透過出力を使う独立した測定用アプリ。専用名は RiggingLab-Pendulum-Probe。iPhone、UDP、ユーザー設定、操作 UI を使わず、保存済みの入力を 7 区間 95 秒の周期で実時間再生する。OBS の操作は含まない。

送受信をまとめて動かす場合は [自動測定の手順と集計範囲](bench/README.md) を参照する。

## マーカーを付けずに指定秒数だけ送る

Spout2 の送信開始時はアクティブな送信元が切り替わる場合がある。既存の配信に影響しない時間帯に、実験用の同名送信元が動いていない状態で使う。リポジトリルートからの 30 秒間の例。

~~~powershell
& .\experiments\player-3d-runtime\start-probe.ps1 -Seconds 30
~~~

[start-probe.ps1](start-probe.ps1) は起動プロセスの PID と出力先を表示し、自動終了を待つ。秒数はアプリがモデルと入力を用意して計測を始めた時点から数える。起動処理と終了処理は別に時間がかかる。受信側からは専用の名前を明示して選ぶ。

## 事前準備

ローカルに準備済みの Unity 2022.3.22f1 プロジェクト local/Unity と local/live-input/ の CSV が必要。以下のコマンドで CPU 検査と専用ビルドを行う。ビルド時は Unity Editor を非表示で起動する。既存の Player や送信アプリは起動しない。

~~~powershell
pwsh -NoProfile -File experiments/player-3d-runtime/test-probe.ps1
& .\experiments\player-3d-runtime\build-probe.ps1
~~~

[test-probe.ps1](test-probe.ps1) は起動引数、送信の切り替え、マーカーの符号化、QPC、CSV の読み取り共有と上書き防止を調べる。GPU と Spout2 は使わない。[build-probe.ps1](build-probe.ps1) は複製済みプロジェクトに計測用ソースとビルド処理だけをコピーし、他の C# とシェーダーも現在のソースに一致することを確認する。出力は local/build-bench/RemieBench.exe と日時付きの local/build-bench-*.log。

## 制御と時刻

[BenchStage](Assets/Probe/BenchStage.cs) はアプリの非表示時と同様にフレーム末尾でカメラを明示的に描画する。Direct3D 11、Linear、1440×1680 の透明黒を線形空間で縮小し、RGB を α で割り戻す。描画目標は 60 fps。実際の更新数は CSV を使って求める。

自動制御では実行ファイルを非表示で起動し、-batchmode -force-d3d11 -screen-width 320 -screen-height 240 と、実行ごとに異なる -logFile の絶対パスを指定する。次の引数を併用する。

| 引数 | 意味 |
|---|---|
| -bench-id | 1〜80 文字の ASCII 英数字とハイフン。既存の sender.csv または sender.png がある ID は使えない |
| -bench-seconds | 1〜1800 の整数秒 |
| -bench-mode off | 同じ記録再生と描画を行い、Spout2 は起動しない |
| -bench-mode plain | 通常の透過映像を送る |
| -bench-mode marked | 計測用の番号を入れて送る |
| -bench-mode still | 区間 1 の 0.75 秒まで読み込んだ姿勢を固定し、5 枚目の送信用画像を sender.png に保存して送信を続ける |
| -bench-cycle 4,6 | 任意。開始後 4 秒から 6 秒まで送信を止めて再開する。停止中も再生と番号の更新は続ける |
| -bench-base 9000000 | 任意。最初の番号は指定値 + 1。省略時は 1。再起動前後の番号範囲を分けるのに使う |

[計測ログ](Assets/Probe/BenchPlan.cs) は local/bench/ID/sender.csv に新規作成する。イベントごと、および実行中は約 1 秒ごとに出力をフラッシュする。起動日時と終了日時は -logFile にローカル時刻と UTC オフセットで記録する。

- event は start、on、frame、shot、off、stop、closed。on と off は送信コンポーネントを有効化・無効化した時刻。共有テクスチャの実際の出現や消失は受信側で調べる。終了時は描画スレッドが送信元を解放する時間を確保して closed を記録する。
- frame は番号。qpc は Windows の QueryPerformanceCounter、frequency は QueryPerformanceFrequency、elapsed は開始からの秒。frame 行ではマーカーと画像を書き込む Graphics.Blit を呼ぶ直前に時刻を取得する。GPU 処理の完了時刻や OBS での表示時刻は含まない。
- segment と sample は最後に適用した区間番号と区間内の実測秒。enabled は送信設定の 0 または 1。初めて有効にするときと切り替えで再開するときに同名送信元が登録済みなら中止する。
- [マーカー用シェーダー](Assets/Probe/BenchResolve.shader) を使うのは marked だけ。先頭と末尾の各 8 画素に同じ番号を入れる。RGBA 順に 32 バイトを並べ、0 がビット 0、255 がビット 1。最初の R が最下位ビット、8 画素目の A が最上位ビット。両端の一致で読み取り途中の不整合を検出する。
- 受信側で記録した番号と送信側の frame を突き合わせる。送信ログと受信側の読み取り時刻の差には描画、転送、受信側のポーリングや集計プロセスまでの待ちも含む。送信元を無効にした時間、アプリの再起動と、受信側が観測できなかった番号を区別する。

## 送信アプリのビルド記録

2026-12-18 13:38 JST にこの PC で CPU テストと非表示ビルドを確認した。local/build-bench-20261218-133808-104.log に最終結果 Success、終了コード 0 を記録。新規ファイルの取り込み時に一度 BenchStage 型を解決できず、Unity の追加コンパイルで解消した。マーカー配列名 tag が Component.tag と重なる警告を受け、後の修正で markerPixels に変更した。

## 送信の途中停止と通常アプリの違い

2026-12-18 13:39 JST の初回試験で、送信を 3 秒で止め、5 秒で再開し、7 秒で終了した。local/bench/smoke-1797568748517530500/smoke-1797568748517530500-3-marked.log の 19 行目に、描画先として選択中のテクスチャを解放する警告が 1 件残った。送信アプリは終了コード 0 だったが、試験側は警告を検出して次のアプリ起動を保留した。ログだけでは警告が出たフレームを特定できない。

Klak.Spout 2.0.6 は送信時に内部の描画先へ画像をコピーする。送信を無効にすると OnDisable がこのバッファを破棄するため、直前のコピー先が RenderTexture.active に残っている場合に警告が出る可能性がある。初回の計測版では終了時に描画先を解除していたが、途中停止では解除していなかった。[BenchStage.SetSending](Assets/Probe/BenchStage.cs) で無効化の直前に描画先を解除し、破棄時にもカメラの出力先を外すように修正した。

2026-12-18 13:46 JST に修正版を再ビルドした。local/build-bench-20261218-134601-313.log は最終結果 Success、終了コード 0。C# の警告とエラー、シェーダーのコンパイルエラーは記録されていない。local/build-bench/RemieBench_Data/Managed/Assembly-CSharp.dll の SHA-256 は DE1833B3FF1E554F6653E7C3D240CB2B59E5C3BD08384F1E438005ECB88FA801。

[通常の振り子版](Assets/LiveStage.cs) は Close で描画先を解除してから送信を止める。操作ボタンから呼ぶ ToggleSender では解除せずに sender.enabled を変更するため、内部バッファが選択されたままなら同じ警告が出る余地がある。通常版の画面描画と計測版の非表示再生では、切り替える時点と直前の描画先が異なり得る。今回の修正は独立した計測版だけに適用した。通常版での発生有無や、通常版のボタンによる停止・再開時の安全性は今回の結果からは判断できない。
