# W4 ハンドトラッキング負荷比較

通常衣装で同じ手振り区間と同じ顔入力を実時間で反復する。本人が OBS を起動したまま、ゲームや他の計測・ビルドを重ねずに実行する。OBS の設定、配信、録画は操作しない。カメラと UDP は開かない。

## 実行

専用 worktree 直下で PowerShell 7 と Node 24 を使用する。W1 の外部台帳、B の通常衣装指入りマニフェストと隔離ビルド、W3 の外部隔離版 Spout 補助プログラム、A の W4 リプレイ子と既存モデル、nvidia-smi が必要。prepare.ps1 と run.ps1 は別々の新規出力先を確保し、既存の試行を上書きしない。

~~~powershell
$dir = 'experiments/hand-tracking-parity/load'
& 'C:/workspace/remie/private/hand-tracking/B/gpu/venv/Scripts/python.exe' -B "$dir/test_report.py" -v
$run = [guid]::NewGuid().ToString('N')
$stage = '<B の build-isolated 作成時の試行 ID>'
pwsh.exe -NoProfile -NonInteractive -File "$dir/prepare.ps1" -Run $run
pwsh.exe -NoProfile -NonInteractive -File "$dir/run.ps1" -Run $run -Stage $stage
# 同じ入力に対して独立に行う追加比較。自律用の Electron と out は既存の検証版を使用する
$gate = '<D の Player 準備済み試行 ID>'
pwsh.exe -NoProfile -NonInteractive -File "$dir/run.ps1" -Run $run -Stage $stage -Companion $gate
# 既存の計測結果を再集計する
& 'C:/workspace/remie/private/hand-tracking/B/gpu/venv/Scripts/python.exe' -B "$dir/report.py" '<run.ps1 が出力した試行ディレクトリ>'
~~~

- prepare は許可済みの wave と W1 台帳を照合し、最初の映像時刻を0とした RGB24 と顔パケットを外部限定領域に用意する。ループ周期は最終時刻に最後のフレーム間隔を足した値。顔の先頭・末尾も同じ周期で切り出す。最初の追跡済みの顔を共通の正面基準にする。
- 測定親は Node で製品の ThreeDTracking、HandRun、HandNative、RuntimeSession を呼び出す。顔を録画時刻で投入し、ON 時は A の検証用実行ファイルで映像を実時間投入する。実機の取得・色変換をファイル読み出しで置き換え、最新1件、推定上限30 Hz、DirectML、安定化と IPC を通す。B は非表示の隔離版 Unity、1080×1920、Spout の名簿と送信名も検証専用。配信者用 Electron の操作画面は起動しない。
- 基本比較は OFF 3 周、ON 12 周、再 OFF 3 周。各条件ともこのほかに先頭1周を予熱に使う。-Smoke では ON 1 周だけを確認する。-Companion では独立した一時スロットと 2D モデルの複製を使い、自律用 Player と隔離版 Spout 送信が稼働したまま OFF 3 周、ON 3 周を測る。相方のブラウザー出力と Control Channel 自動接続は OFF。終了時は 2D 送信子の正常終了も確認する。

## 読み方

- 実データ、処理結果、実測、ログはすべて外部 D の試行先に限定。report.py は集計を標準出力に返す。配列は平均・95百分位・最大の順。render、sender、faceAck、received、handAck のみ先頭に Hz を置き、後の3要素は間隔 ms。
- render は Unity 描画提出末尾、sender は隔離版送信記録。手の ACK は Stage が観測を受け取って返す通知で、遅れて採用されなかった観測にも返る。表示した姿勢の更新回数、実画面の表示通知、発光、OBS 受信時刻は直接測定しない。
- arrivalMs と ackMs は再生予定時刻から親の観測受信、手 ACK まで。childToHostMs は子の ageUs 算出後から親の受信まで、hostToAckMs は親の受信から手 ACK まで。基準は Windows QPC。物理カメラの遅延は含まない。seqSteps は受信列で隣り合う映像連番の差。sameAckIds は同じ集計窓内の連番を比較するので、境界をまたぐ応答に注意。
- native は予熱開始から子終了までの集計。published は最新1枠に投入、inferred は前処理・同期 ORT・復号と安定化まで完了、skipped はその差で、置換や終了直前の未完了を含む。推定処理の単位は µs。totalReceived と totalHandAck も予熱と終了境界を含む。OFF、ON、再 OFF の各集計値からは予熱を除外する。
- CPU は Node 測定親、Unity、ON 時の推定子の合計を論理 CPU 数で割った百分率。自律 Player、OBS、計測補助プロセスは除外。GPU は nvidia-smi の GPU 0 全体の使用率、VRAM は同じ GPU 全体の使用量 MiB。ほかのアプリの影響を含み、個別アプリの増減と断定できない。監視は約1秒ごとに行い、OBS が検出されない場合や標本が不足した場合は集計を中止する。
