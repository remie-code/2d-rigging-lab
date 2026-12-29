# ハンドトラッキングの再生比較

製品の機能や配布依存に含めない。Windows の専用 worktree 直下から次を実行する。Python は実験用の既存環境、台帳照合は PowerShell 7 を使う。W1 の手順では実機・UDP・GPU 推論・Unity は起動しない。

~~~powershell
$p = 'C:/workspace/remie/private/hand-tracking/B/gpu/venv/Scripts/python.exe'
& $p -B experiments/hand-tracking-parity/test_timeline.py -v
& $p -B experiments/hand-tracking-parity/recorded.py check
~~~

合成試験は Python 標準ライブラリで動く。A の contract-stream.exe が未ビルドの場合だけ実 CLI 検査をスキップする。check は採用済み8区間を全件復号する。初回の台帳作成に限り check を pin に替える。pin は既存の台帳を上書きしない。不一致時は差し替えずに原因を調べる。

## 入力の固定

- 隣の hand-tracking は実験版 4f3990d4878dd3a3721faf06560ed1730547f8ef 固定。HEAD と実験ソースの未コミット差分を検査して、同版の comparison/recordings.py の権限検査・採用一覧と tracking/replay.py の録画検査を再利用する。B/w2/summary.json の選択だけを採用し、旧方式の推定結果は使わない。
- 本人指定の正面上部から talk、raise、wave、gestures、both、touch、return、free を各1件。非合成、完了、無回転、非鏡像で品質合格または UDP 遅延警告のみ。PNG の形式・寸法、索引・連番・範囲、顔パケットの件数・時刻・正規 Base64 を検査。動画の同時刻は A の厳密増加条件に合わないため改変せず中止。顔の同時刻は到着順を保つ。
- 外部の C:/workspace/remie/private/hand-tracking/product/D/w1-inputs.json に試行 ID、寸法、時間範囲、件数、manifest・顔入力・映像入力の SHA-256 を固定。映像ハッシュは連番、時刻、寸法を含む A 入力全体を先頭から計算する。本人、管理者、SYSTEM のみに権限を限定。台帳、録画、顔情報、関節、画像、測定値をリポジトリに持ち込まない。原本は読み取り専用。通常の標準出力に試行 ID、画像、顔、関節を出さない。

## W2 用の境界

- A の検証 CLI は試行ごとに新規起動。timeline.exchange は stdin に little-endian の uint64 seq（元の連番+1）、uint64 t_us、uint32 width、uint32 height の24バイトと、上から順・行幅 width×3 の RGB24 を送る。各入力に対し stdout の UTF-8 JSONL を1件ずつ受け取る。両系列で同じ RGB を使う。呼び出し元で最後に stdin を閉じ、余分な出力なし・終了コード0を確認する。W1 の実 CLI は全欠測を返す契約検査用。
- 応答は [共有例](../../discussion/runtime-player/architecture/hand-observation-v1.json) に従う。世代1、元と同じ連番変換・時刻・寸法、ageUs は送信時の経過であり再生時刻に足さない。左右は本人基準、座標は未反転の画像 px。手が全欠測なら held=false、lastDetectedUs=null。手に有効点がある場合、検出なら撮影時刻、保持ならそれより前の時刻。
- timeline.draws は試行先頭から全件を読み、描画時刻以下で未処理の観測を順番にまとめる。顔は独立した入力。実験側 avatar/live.mjs の liveInput に元の type=face、seq、t_us、raw_b64 を渡して得る {type:"face",seq,t_us,tracked,pose} の最新1件を両側へ渡す。未着は null、未追跡は pose=null。描画側で seq が変化したときだけ新着として扱い、100 ms を超えたら失効。W1 の録画検査はダミーの未追跡マーカーで時刻のみを検査。実際の顔変換は W2 で行う。
- B へは各試行1ファイル、UTF-8 JSONL で {frame,tUs,observations:[{observation,motionMirror}],face}。frame は0始まり、tUs は round(frame×1,000,000/60)。最初に試行時間以上となる描画まで含める。反転設定は試行内で固定し、変更時は両系列を先頭から再生成する。シークや再生速度の変更は描画済みの同一 frame に対して行う。
- 実験 LiveViewer.cs に合わせ通常衣装、挙手時のみ、位置 (0,1.34,2)、Euler (0,180,0)、垂直 FOV 24°、960×540、HDR 無効、背景 RGB (0.33,0.40,0.51)。左右とも 00000000.png から始まる8桁の背景付き PNG とし、欠番、寸法違い、時刻違いは比較を中止。W2 はアバター2画面のみを表示し実写を載せない。

## W2　アバターの同期比較を再生成する

先に上の check を通す。A の product/A/w2/rtmw-trial.exe と同じ場所に本人保有の end2end.onnx が必要。B の通常衣装の旧・指付き検証モデルと Node.js 24、Unity 2022.3.22f1 も使用。以下は他の Unity・GPU 検証と重ねず、1コマンドずつ成功を確認する。新規生成ごとに別の試行 ID を指定する。

~~~powershell
$d = 'experiments/hand-tracking-parity'
& $p -B "$d/test_pair.py" -v
$run = [guid]::NewGuid().ToString('N')
& "$d/baseline.ps1" -RunId $run -Probe
& $p -B "$d/paired.py" $run
& "$d/baseline.ps1" -RunId $run
& 'experiments/hand-tracking-rig/replay.ps1' -Model '<Bのモデル検証ID>' -Run $run
$product = '<上記が出力したBの描画プロジェクトID>'
& $p -B "$d/finalize.py" $run $product
& $p -B "$d/viewer/compare.py" $run --check
~~~

- baseline.ps1 が実験版の Stage3D、RenderArms.cs と LiveViewer.cs の姿勢計算・カメラ・光源を外部専用プロジェクトに組み込む。最初に通常衣装の初期関節を取得し、描画時に同じ関節か照合する。LiveViewer の受信時計を録画時刻、描画間隔を 1/60 秒に置き換え、腕と顔の鮮度は各入力の受信時刻に基づく。Unity Editor 内で同一 tick のメッシュ再利用を避けるため毎コマ BakeMesh する。
- paired.py は同一の復号済み RGB を実験の infer_rtmw と A の推定 CLI に順次渡す。実験の DirectML 配置確認は黒画像で行い、診断先のみ試行内に変更。実験の stabilize_rtmw、transform.mjs 経由の liveInput で試行ごとに独立して手・顔を計算し、左右共通の時刻に展開する。実験版の手は受信順に処理した最後の姿勢をその描画に使う。手の保持・有効性の差と共通有効点の座標差を differences.json に記録する。製品側のモーション処理は B の独立した再生で行う。
- finalize.py は B が実際に使った入力と元の JSONL の一致、左右の全描画時刻・顔・観測連番、画像枚数、全 PNG の復号・原寸・単色でないことを検査する。製品の画像を D の同じ区間へ複製し、画素差の集計を render-check.json に保存。すべて通過してから comparison.json を作る。試行 ID は [同期ビューア](viewer/README.md) に指定する。表示速度は実機性能を示さない。

### 初回描画の検査と既存結果の保全

初回の検証では左右とも talk の最初の画像だけが単色になった。現在は両側とも最初の描画でカメラの描画と読出しを1度行い、再度メッシュを更新してから画像化する。姿勢の計算は1回。新規生成時は上の通常手順を使う。

暖機前の全件描画を検査した際は、両側で同じ元入力の先頭2コマを別プロジェクトで再描画した。元のファイルを残したまま、次の手順で両側の2コマ目がそれぞれ元の PNG とバイト単位で一致した場合だけ先頭を補った。元の試行と異なる ID を使い、新しい試行に検査済みの全ペアを配置する。

~~~powershell
$prefix = [guid]::NewGuid().ToString('N')
& 'experiments/hand-tracking-rig/replay.ps1' -Model '<Bのモデル検証ID>' -Run $run -FirstPair
$first = '<Bの先頭2コマの描画プロジェクトID>'
& "$d/baseline.ps1" -RunId $prefix -PrefixFrom $run
& $p -B "$d/finalize.py" $run $product $prefix $first
& $p -B "$d/viewer/compare.py" $prefix --check
~~~
