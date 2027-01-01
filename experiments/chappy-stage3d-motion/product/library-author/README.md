# W5 発話46本の制作

[発話対応表](../../catalog/takes.json)の番号から [製品の演技データ](../../../../apps/runtime-player/assets/stage3d-motions/speech/) を作る。10・11・19・34・45・47は[本人確認済みのW3版](../author/README.md)を維持する。`build.mjs` は残り46本だけを書き出す。

## 採取と移行

- [W0](../../README.md) の入力58件を検証し、35-liteの独立したUnityプロジェクトで現在の書き出し姿勢を基準に採る。43本は [LibraryPose](../../LibraryFilm.cs) に旧スコアを渡す。48・50は [WryPose](../../WryTrio.cs)、49は [DeflatePose](../../Deflated.cs) を直接実行し、旧版と同じフレームで苦笑の指示を出す。これらのC#は制作環境にだけ置く。
- 全46本とも40 Hz、先頭の時刻は0 ms。[旧撮影](../../suite/timing.json)のフレーム数に25 msを掛けて尺とし、最後の標本は端値のまま25 ms保つ。撮影前の揺れの馴染ませ区間と台詞の開始時刻は、演技の起点に加えない。27番のように先頭から動いている姿勢もそのまま残す。
- 単体試作に移行指示がないため、割り込みの入口は0 msにした。出だしに驚きや身を引く動きがある6・23・29・35〜41はW3の34、苦笑48〜52は47、残りは11の部位別の引き継ぎ時間を使用。演技の途中で移ったときの見え方や余韻は現在姿勢にも依存する。
- 胴と両腕の13役は基準回転へのモデル正面座標の差分、左右の親指を除く指24役は親に対する局所差分を使う。腰位置はW3の身長1.61796 mで割る。追加46本には顎へ手を添える指定がなく、脚の接地と揺れは再生時に共通処理が行う。
- 共通スコアは列3・4の瞳に基準の横−0.1、縦−0.23を足す。個別3本は閉眼前の値に戻し、完全閉眼中だけ前後から補間する。注視重みは1。38番だけは9標本で笑い目と瞬きが重なる。[act.py](../../suite/act.py)で既に弱めた瞬きを戻し、製品再生時の笑い目の重みで元の瞬きを再現する。
- 驚きと苦笑は閉眼合成前の値を採る。口角を残し、母音・Ink・MouthFlatは製品側で実入力に応じて合成する。旧音声や口パク、録画やモデル一式は演技ファイルに含めない。

## 検査と再生成

リポジトリ直下から実行する。配布元だけで行う検査は、番号・注視先、既存6本のSHA-256（改行はLFに統一）、46本の役、尺、キー、個別3本の苦笑指示を確認する。

```powershell
node experiments/chappy-stage3d-motion/catalog/verify.mjs
node experiments/chappy-stage3d-motion/product/author/verify.mjs
node experiments/chappy-stage3d-motion/product/library-author/verify.mjs
```

完全再生成では、[W3と同じ外部入力](../author/README.md#再生成)、Unity 2022.3.22f1、Python 3.11、NumPy、Nodeを使う。保全済みの旧撮影一式がある場合の例。新しい作業先を指定する。

```powershell
$product = 'experiments/chappy-stage3d-motion/product'
$work = "$PWD/tmp/w5-$([guid]::NewGuid())"
& "$product/author/sample.ps1" -Source tmp/chappy35-links -ExpressionSource tmp/chappy35-links -Work $work -PrepareOnly
& "$product/library-author/sample.ps1" -Work $work
node "$product/library-author/build.mjs" $work "$work/rebuilt"
node "$product/library-author/verify.mjs" $work "$work/rebuilt"
```

後半2行の `"$work/rebuilt"` を省くと配布元の46本を更新・検査する。別出力先を使う場合も、基準となるW3の6本と校正は配布元から読む。比較撮影では同じ作業先の `suite` と `take47`〜`take50` の入力を使える。

初回採取では9,772標本、116,244キー。元の標本時刻での復元差は回転0.008026度、腰0.016193 mm、表情・閉眼を合成した視線は0.000301以内。追加表情は苦笑12本、驚き16本、笑い目15本で、一部の演技は複数の表情を使う。これらの差は演技ファイルの復元精度で、実再生の姿勢引き継ぎ、独立した瞬き、口の入力、揺れや画像の一致は別途確認する。
