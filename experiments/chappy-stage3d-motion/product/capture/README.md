# W3の同期撮影

[制作工程](../author/sample.ps1)の作業先を使う。Unity 2022.3.22f1、Windows、D3D11、旧版の表情用C#、35-liteの制作Prefabと22役・指30本のmanifestが必要。Unity EditorとGPUを他のビルド・撮影と同時に使わない。モデルの登録先やアプリ本体には書き込まない。

```powershell
$work = "$PWD/tmp/chappy-w3-d"
$shoot = 'experiments/chappy-stage3d-motion/product/capture'
& "$shoot/capture.ps1" -Work $work -Pass legacy
& "$shoot/capture.ps1" -Work $work -Pass product
python -X utf8 "$shoot/verify.py" $work
```

両方の撮影に `-Scenario think-e3`、検証に `--scenario think-e3` を付けると主比較だけを作る。製品用の6本と校正は `apps/runtime-player/assets/stage3d-motions` を読み、別の制作先は `-Motions` で指定する。旧版の撮影後だけで検証する場合は `--legacy-only` を使う。`frames/<場面>/<版>/done` がある版は再撮影を省くため、制作物や製品ソースを変えた場合には新しい作業先を使う。完成した画像は[比較ページ](../page/render.py)に渡す。

## 各場面の条件

全版とも30 fps。画角は[旧Links](../../Links.cs)のp配信・s斜め65度・f全身。0始まりで36枚分を事前に進め、撮影は0から。主比較の108枚目の切替は時刻3.6秒。旧共通のMouthとInkの5母音を照合し、その母音列を旧個別版にも与え、製品版ではフレーム入力として渡す。旧個別版の体・手・視線にはそのままCarryを使う。旧個別版独自の口の開きと旧共通のフェードの差はこの比較から外している。音声・マイク・カメラの実入力はない。

|場面|演技と切替フレーム|枚数|旧版の扱い|
|---|---|---:|---|
|think-e3|考え込み→108 笑いE3|360|Links 1共通と7個別|
|turn-think|振り向き→108 考え込み|360|Links 6|
|lean-startle|前傾→108 驚き|360|Links 4|
|wry|苦笑い47|219|WryPoseを30 Hzで評価し、40 Hzの口と表情を直前の標本から取得|
|rise-e3|手の上昇中→66 笑いE3|330|旧Linkに今回の時刻を適用|
|release-e3|手の下降中→181 笑いE3|420|旧Linkに今回の時刻を適用|
|third|考え込み→108 笑いE3→150 驚き|360|解放中のLinkに再度Linkを適用|

旧Linkは直前の演技に付いた顎接触フラグを見る。製品版はその時点の重みを引き継ぐ。上昇・下降の2例は重みがゼロで、thirdの150フレームが拘束を解く途中に当たる。

## 製品経路と計測

[撮影用アダプタ](ProductRunner.cs)を製品ソースのコピーと同じEditor用アセンブリでコンパイルし、旧版の同名クラスから分離する。STAGE_HOSTを有効にし、承認一覧とファイルのSHA-256をローカルで作る。StageAutonomous.Activateで6本・指・脚・顎を確認し、時刻0からbeginとplayを同一フレームで送る。StageAutonomousInboxとStageAutonomous.Tickを通してStageMotion、AutonomousDriver、揺れを進める。自動瞬きの乱数種は42。再生終了後は製品の待機に戻る。旧版は終端以降も元の関数を評価する。親の選択、IPC、AssetBundleからの復元やOBSはこの比較で検証しない。

- `vowels.csv` は描画前のAIUEO。各フレームで口とInk、共通版と別版の一致を確認する。
- `trace.csv` のleftMm・rightMmは基準足首からのずれ、indexChinMmは旧Dの108フレームを基準とした頭に対する右人差し指第3節の距離。wristStepMmとheadStepDegは直前のフレームからの変化。靴底の接地・顔と指のメッシュの食い込みは画像で別途確認する。
- 製品のplaySeq・clipMsは受理した演技の順番とキュー込みの時刻。contactは拘束重み、footSlipMmは製品が解いた両足の最大ずれ。wristErrorMmはIK目標からの誤差で、拘束を解いた後は0。検証では完全保持中を分け、腕の動きの良否を誤差だけで判定しない。
