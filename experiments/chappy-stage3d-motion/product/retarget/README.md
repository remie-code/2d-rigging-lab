# 異なる体格で同じ身体曲線を再生する

対象は [W1と同じ](../../../../discussion/ai-cohost/implementation/waves/chappy-stage3d/wave-1-b.md) Remie v1.8 **振袖版**。通常衣装は対象外。専用Exporterの `remie-v1.8-furisode`、[このbundle](remie.json) の `avatar.bundle` と `model.stage3d.json`、指30役・袖4役・顔7役が必要。配布元、登録スロット、通常ビルドに書き込まない。

## 再現

Windows、PowerShell、Node 24、Unity 2022.3.22f1、D3D11。GPUを使うため他のUnity撮影と分ける。リポジトリ直下で `$model` を手元のフォルダに合わせ、毎回短い新規作業先を指定する。

```powershell
$test = 'experiments/chappy-stage3d-motion/product/retarget'
$model = 'D:/external/remie-furisode'
$work = "$PWD/tmp/chappy-w7-body/$([guid]::NewGuid().ToString('N'))"
& "$test/run.ps1" -Model $model -Work $work
# 撮影後に入力、校正、認可結果、計測値、画像の重複を再検査する
node "$test/verify.mjs" verify $work
```

[run.ps1](run.ps1) は専用のEditorプロジェクトを作り、製品の `StageAvatar`、`StageMotion`、`StageAutonomous` とFormatを使用する。[入力準備](verify.mjs) は `original` に配布元の発話52本・待機22本と [追加例](../extensions/README.md) の3本をバイト単位で複製する。`body` では非対応の顔と視線トラックだけを機械的に除く。Blink、EyeSmile、身体、指、腰、接触、入口、尺は維持する。変更不要な5本は元と同じバイト列。同じ校正を両方に使い、ハッシュと各クリップの内容を再検査する。

[測定](Retarget.cs) は `plan.json` の一覧を使う。原本は `StageMotionLibrary.Load` で対応を判定し、身体の比較用コピーを `Activate` して30 fps、乱数種42、母音と反射入力なしで各1回再生する。開始前は45枚の待機。発話は `begin` と `play`、仕草は持続姿勢 `listen-tilt` を45枚進めてから重ねる。毎フレーム入力番号と再生時刻または姿勢・仕草IDを確認する。親の候補選択、実時間通信、OBS送信は含まない。

## このモデル用の調整

- [remie.json](remie.json) は1件を全クリップで共有する。`unity.log` の `SKINHEIGHT` は等倍のスキンで髪と装飾を除いた Portrait 上端 1.604254 m と Cloth 下端 0.0639992 m。差は 1.540255 m（[35-lite](../author/README.md) は 1.61796 m）。書き出し時の基準姿勢を使い、脚4役のパスは Remie_Rig 配下に合わせる。
- 右手は考え込み3.6秒の `Index3.R` を手首局所で採り、頭局所の目標を右52、上38、前99 mmに置いた。手首の向きと肘の方向は35-liteと共通。手首の誤差は解いた目標まで、指は末節の原点から頭局所の目標までを測る。肌や指先表面の接触量は測っていない。

## 判定の読み方

`results.json` の `original` では既存発話0/52、待機2/22（chin-dip、long-exhale）、追加3/3が対応。発話52本はすべて口角と視線を要求し、うち苦笑13本・驚き17本。待機20本も視線を要求し、うち3本は口角も使う。振袖版の顔は瞬き、笑い目、5母音のみ。非対応の原本をそのまま製品で選べるとは判断しない。

`body` は77本、`playback` は13,803枚。足首の最大ずれは0.5531 mm。以下は各接触の最大重みの区間。手首は重みで混ぜた目標に追従するため、0.8では指が頭側の目標から離れる。回帰検査はこの組で足首と手首を1 mm未満、指をそれぞれ2 mm・20 mm未満とした。他の体格の合格基準にはしない。

| 対象 | 重みと枚数 | 手首の最大誤差 | 指と目標の最大距離 |
|---|---|---|---|
| wonder-ponder-v1 | 1.0、76枚 | 0.00050 mm | 1.80 mm |
| cinema-chin | 0.8、626枚 | 0.00054 mm | 17.76 mm |

確認用に5場面の正面・斜め60度・全身を `<id>-{front,side,full}.jpg` に保存する。Editorの同一更新内で前の姿勢が残らないよう、撮影時に各スキンを `BakeMesh` する。手を振る1秒の全身と考え込み3.6秒の正面で、右の振袖が腕と一緒に上を向く。[追跡時の袖補正](../../../../apps/player-3d/Unity/Assets/Stage/Motion/Body/HandMotion.cs) は [自律時の処理](../../../../apps/player-3d/Unity/Assets/Stage/Motion/StageMotion.cs) では実行されない。袖4役の認識と衣装の自然な追従は別に確認する。体格調整だけでこの振袖の見え方は解決していない。
