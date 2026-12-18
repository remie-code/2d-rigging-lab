# Wave 2　書き出したモデルと採用版を比較する

[比較の基準と撮影条件](../README.md)・[入力とモデルの対応](../contract.md)・[再生専用の実装](../../../../apps/player-3d/Unity/Assets/Stage/Motion/Replay/StageMotionReplay.cs)。

通常の Player と分け、`STAGE_MOTION_REPLAY` を指定した専用ビルドで動かす。書き出したモデルを StageAvatar で読み、記録と校正を StageInputFrame にして StageMotion に渡す。Unity の同一プロジェクトでのビルドと GPU 使用は担当間で順番を調整する。UDP、ライブの校正、Spout2、OBS は使わない。

## 再現する

PowerShell からリポジトリ直下で実行する。事前にモデルの書き出しと [ローカルの記録・基準](../README.md) が必要。ビルドは [Stage 3D の手順](../../../../apps/player-3d/README.md) に従い、専用ビルドがあれば省略できる。

~~~powershell
& ./apps/player-3d/build.ps1 -Replay
~~~

Python 3.10 以降で基準を検査し、未使用の実行名ごとに入力・校正・撮影指定だけを用意する。出力とログは Git 管理外の `local/<実行名>/` に残す。やり直すときは新しい名前に変える。

~~~powershell
$tools = 'experiments/player-stage-phase3/motion/replay'
$name = 'w2-new'
python -B "$tools/prepare.py" $name
if ($LASTEXITCODE) { throw 'Replay preparation failed' }
$run = (Resolve-Path -LiteralPath "$tools/local/$name").Path
$model = (Resolve-Path -LiteralPath 'experiments/player-stage-phase3/export/local/model/model.stage3d.json').Path
$exe = (Resolve-Path -LiteralPath 'apps/player-3d/local/build-replay/Stage3D.exe').Path
$p = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru -Wait -ArgumentList @(
    '-batchmode', '-force-d3d11', '-stageMotionReplay', ('"{0}"' -f $run),
    '-stageModel', ('"{0}"' -f $model), '-logFile', ('"{0}\player.log"' -f $run)
)
if ($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath "$run/completed")) { throw 'Replay failed' }
Select-String -LiteralPath "$run/player.log" -SimpleMatch '[MotionReplay]'
~~~

`completed` のバンドル SHA-256 を対象モデルのマニフェストと照合する。全7区間を区間ごとに初期化し、記録時刻の差で全件を処理する。区間2の156番と288番までをそれぞれ先頭から再生し、姿勢を止めて髪だけを12秒まで進める。撮影は3秒後まで。以前の比較対象の `loose` は含まない。

最後に、区間2の204番の観測値をもとに **模擬の無通信と再校正** を試す。60 Hz で1秒傾け、同じ観測のまま Stale と Disconnected を各1秒、復帰後の入力を1秒与える。傾きの絶対値が順に減り、復帰で増え、この姿勢を正面として新しい校正を渡すと0に戻るかを確認する。結果はログに分け、収録比較のCSVには混ぜない。実際の通信路、配信用カメラ、透過、fps の検証は別に行う。

## 数値と映像を確認する

以下は CPU だけで実行できる。動画と静止画には Pillow、メイリオ、PATH 上の FFmpeg（libx264）が必要。

~~~powershell
python -B "$tools/../baseline.py" --compare $run
if ($LASTEXITCODE -notin 0,2) { throw 'Incompatible evidence' }
python -B "$tools/media.py" $name
~~~

- 数値比較の終了値2は列別の差がある場合。基準の [比較手順](../README.md) に従って該当時点を確認する。検査で条件不一致や証拠欠損が見つかったら比較を中止する。
- `media.py` は対象JPEG全1,501組の寸法とRGB差を確認し、群ごとに画像単位の平均絶対差の最大値と、単一成分の最大差をファイル名つきで表示する。既存の `review/` は上書きしない。
- `review/front.mp4` は19.9秒の正面抜粋で、呼吸、首と肩、追跡の復帰、前傾、表情、会話を並べる。`rear.mp4` は13.8秒の背面抜粋。`hold-front.mp4` と `hold-rear.mp4` は各8.7秒で、実測の動きと模擬停止を画面内に表示する。いずれも左が採用版、右が候補、20 fps、音声なし。
- 同じ場所に正面・背面の静止画を各45枚、停止試験を各8枚作る。例として `front-2-0204.jpg` で胸前の房と肩、`hold-rear-156-032.jpg` で停止0.3秒後の毛先を見る。
