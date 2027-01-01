# W3の代表6演技と35-liteの校正

リポジトリ直下で `node experiments/chappy-stage3d-motion/product/author/verify.mjs` を実行すると、外部素材なしで[配布元](../../../../apps/runtime-player/assets/stage3d-motions/)の6本と校正の対応、役、値域、尺、接触の進行を検査できる。

## 採った曲線

[旧撮影コード](../../README.md)と同じ partial class に、制作時だけ [Author.cs](Author.cs) を加える。番号は [takes.json](../../catalog/takes.json) の clipId を引くために使う。

| 番号 | 採取元 | 秒 | 入口 |
|---|---|---:|---|
| 10 | Turn の Pose(t, true) | 8 | Partner |
| 11 | Five の Gesture(t, 1) | 8 | Lean |
| 19 | Laugh の LaughBreath（E3） | 10 | Amused |
| 34 | Five の Gesture(t, 2) と Links の驚き | 8 | Startle |
| 45 | Five の Gesture(t, 3) | 8 | Think |
| 47 | WryTrio の WryPose(t, 47) と苦笑 | 7.3 | 先頭から。旧Linkがないので移行時間はLeanを使用 |

47は40 Hz、ほかは30 Hzで、終端の値も採る。旧 [Links](../../Links.cs) の stance、hold、drop と部位別の終了時刻をミリ秒にした。驚きは入口1.47秒以降の最初の標本から旧共通版の3回の指示、苦笑は旧47の5回の指示で、旧ExpressionResponseの閉眼合成前の値を記録。旧視線は閉眼係数を除き、完全閉眼区間だけ前後を結ぶ。視線の重みは1。母音、Ink、揺れ、脚IKは記録しない。指は旧作が動かした左右4指の各3節。

35-liteの書き出し姿勢をそのまま基準にした。脚の4パスは実骨から採り、右手は考え込み108/30秒でIndex3.Rの位置を頭と手首の局所にメートルで記録。頭に対する手首の回転と上腕から肘への方向もこのときの値。接触重みは2.50〜2.84秒に上げ、5.37〜5.70秒に下げる。

身長は髪と装飾を除く。Unity 2022.3.22f1で得た `heights.json` のPortrait上端にはBakeMesh後のTransformPointで1.1倍のスケールが重複する。[build.mjs](build.mjs) で原点 −0.1482732 m を中心に一度戻し、等倍のGarment下端を引く。FBXのPortrait頂点上端1.60479760 m × 1.1 − 0.1482732 m とGarment下端 −0.00095592 m からも1.61796 m。作業用の `profile.json` は補正前なので、そのまま製品に配置しない。

## 再生成

Windows、PowerShell、Node、Unity 2022.3.22f1。独立した新規作業先を使う。`$source` は[制作側35-lite](../../README.md#外部入力を用意して撮影する)または保全済みの旧撮影プロジェクトの親、`$face` は旧表情版 b11eb3da の `apps/player-3d/Unity/Assets/Stage/Motion/Face`。旧撮影一式があれば両方に `tmp/chappy35-links` を指定できる。モデル実体は[W1の30指版](../../../../discussion/ai-cohost/implementation/waves/chappy-stage3d/wave-1-b.md)を `apps/player-3d/local/chappy-w1-bind/models/runtime` に置くか、`-Runtime` で別のディレクトリを指定する。

```powershell
$author = 'experiments/chappy-stage3d-motion/product/author'
$work = "$PWD/tmp/w3-$([guid]::NewGuid())"
& "$author/sample.ps1" -Source $source -ExpressionSource $face -Work $work
node "$author/build.mjs" $work "$work/rebuilt"
node "$author/verify.mjs" $work "$work/rebuilt"
```

`sample.ps1 -PrepareOnly` はUnityを開く前まで。`build.mjs` は出力先を省略するとリポジトリ内の配布元7ファイルを更新する。`verify.mjs` は作業先だけ渡すと配布元を元サンプルと比較する。両方とも登録や稼働環境は変更しない。

初回採取の1,558標本を21,148キーに削減し、元の標本時刻で再評価した最大差は回転0.010001度以内、腰0.0161 mm以内、表情・視線・接触重み0.000300以内。これはキー削減の誤差。実再生時の接地、接触、割り込みと見え方は比較撮影で別途確認する。
