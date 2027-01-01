# W5 発話52本の比較撮影

35-liteの制作Prefab、22表情・指30本のmanifest、製品の校正と発話資産を使う。Windows、Unity 2022.3.22f1、D3D11、Python 3.11とPillowで検証。私的モデル・画像・音声・Unityプロジェクトは配布しない。

## 再現手順

[W3制作](../author/README.md)の `sample.ps1 -PrepareOnly` で新規作業先を用意し、[W5の採取](../library-author/sample.ps1)を済ませる。`$archive` は旧撮影の `suite/01`〜`52` と `take47`〜`50` があるディレクトリ。保存画像がない場合は[W0再撮影](../../README.md)の `prepare_inputs.py`、`prepare.ps1`、Unityの `LibraryFilm`・`Deflated`・`WryTrio` を独立した作業先で実行し、その出力を使う。リポジトリ直下から実行する。

```powershell
$shoot = 'experiments/chappy-stage3d-motion/product/library-capture'
$work = "$PWD/tmp/chappy-w5-d"
$archive = "$PWD/tmp/chappy35-links"
python -B -X utf8 "$shoot/prepare.py" $work $archive
if ($LASTEXITCODE) { throw 'Legacy input mismatch' }
& "$shoot/capture.ps1" -Work $work
python -B -X utf8 "$shoot/verify.py" $work
```

[旧素材の配置](prepare.py)は47本の口形入力を再生成済みのファイルと照合し、連番画像の種類・寸法・ハッシュを確認する。旧作業先のファイルには書き込まない。[撮影](capture.ps1)は既定で [配布元](../../../../apps/runtime-player/assets/stage3d-motions/) を使う。別の校正と発話を試す場合は `-Motions` と検証の `--motions` に `profiles` と `speech` を含むパスを渡す。撮影は `done` がある番号を省くので、資産やコードを変更した場合は新しい作業先を使う。

## 映像と同期

各版とも40 fps、開始は0枚目。旧試作と製品は同じ画角で、正面pが832×880、側面90°のsが832×880、全身fが576×1008。`frames/NN/{legacy,product}/000p.jpg` などの連番と `done` を[比較ページ](../library-page/render.py)に渡す。音声は含まない。

- [旧カタログ](../../catalog/takes.json)の47本では旧原画を使う。47〜50は `lips.txt` の5列、ほかは `score.txt` の末尾5列がAIUEO。47はW3で採用されたWryTrioの同じ演技で292枚。
- 残る5本は[W3で選んだ振付](../author/README.md)を同じ時刻で40 Hzに再サンプルし、旧試作を撮り直す。下表の5本ではW0の発話時刻や口パクを置き換え、W3振付にある開口を使う。10と45は母音入力が常に0。34の驚きは旧ExpressionResponseの30 Hzの値を線形補間する。いずれも製品に渡した母音と描画前のMouth・Inkを照合する。

|番号|比較に使用する旧演技|W0枚数|比較枚数|
|---|---|---:|---:|
|10|振り向き Pose B|164|320|
|11|前傾 Five B|252|320|
|19|笑い LaughBreath E3|236|400|
|34|驚き Five C|232|320|
|45|考え込み Five D|200|320|

[撮影本体](LibraryCapture.cs)は番号ごとにモデルを初期化する。[製品用アダプタ](LibraryRunner.cs)は元の製品ソースに `STAGE_HOST` を定義し、当該クリップと校正のハッシュをStageAutonomous.Activateで検査する。撮影前の待機は通常40枚、47〜50と撮り直しの5本は48枚。0枚目でbeginとplayを送り、毎回25 ms進めて最終姿勢を撮る。製品版には待機からの引き継ぎ、ランダムな瞬き（種42）、口角や目の合成、接地、揺れが含まれる。旧版は冒頭から試作の姿勢を評価する。複数の注視先が同じ演技を参照する場合は最初の注視先で1本だけ撮る。映像で比較するのは52クリップ。全注視先の選択、実音声からの母音推定、親との通信やOBSは別試験である。

[検証](verify.py)は両版の11,744枚ずつを3画角で照合し、保存済みの旧原画のハッシュ、`approved.json` の承認ハッシュ、`trace.jsonl` の時計・母音・形状の範囲・注視方向と計測値を調べる。`--through 10` のように途中まで検証できる。足首と手首の値は骨と計算目標の距離を示す。指先と肌の重なり、靴底の見え方は映像で確認する。
