# W4 映画館版の持続姿勢

[旧試作](../../README.md)の25秒間を採り、画面の動きへの反射を別入力にした。[配布元](../../../../apps/runtime-player/assets/stage3d-motions/neutral/)では `when.attention` を `game` に限定。いずれも重み1、再選択までの待ち時間0 ms。旧作の持続姿勢の時間設定から、入口は先頭、腰2秒、各部はLinksの標準速度、手は新しい姿勢へ1秒で解放とした。

| 旧作品 | ID | 待機の原本 | 映画館補正 | 瞳の基準Y |
|---|---|---|---|---|
| 0 アークナイツ | cinema-chin | Watch(t, 2) | AudienceFilm の顎に手 | 0.05 |
| 1 エルデンリング | cinema-lean | Watch(t, 1) | ScreenFilm の前傾 | 0から0.07、終盤に0.05 |
| 2 エンドフィールド | cinema-rest | Watch(t, 0) | AudienceFilm の腕を下ろす姿勢 | 0.065 |

[Cinema.cs](Cinema.cs) では [Stay.cs](../../Stay.cs) の呼吸係数0の演技、重心移動、瞬きと口角を使い、[AudienceFilm](../../AudienceFilm.cs) と [ScreenFilm](../../ScreenFilm.cs) の映画館版の首と頭の補正を加える。頭は画面入力がないときの向きで、初期の向きの補正は上下−5度、左右は順に0・10・9度。旧作どおり顎に手を添える途中から手首と肘が顔に追従し、4.5秒以後は旧Linkから採る。

瞳は[旧反射計算](../../gaze/run.py)の入力なしで横0.28、縦−0.14に画角Cの＋0.14と表の補正を加えた。Stayの固定の読み順や特定のゲーム録画への反応は含めない。`gaze.weight` は0にして、製品が画面入力から瞳と頭の動きを重ねられるようにした。

## 頬に指を添える位置

[W3](../author/README.md)の体格、脚と顎の校正を維持した。W3の考え込みの位置に手首を完全に固定すると、映画館版の−29度の配信画角では頬と人差し指の間に隙間が見えた。旧映画館版と校正位置の手首の差は頭の局所で約（−11.7、＋13.5、＋8.7）mm。指を伸ばすだけでは届かないため、[chin.mjs](chin.mjs) でこの演技の右上腕、前腕、手首を調整した。35-liteの骨長と旧姿勢で指先が元の位置に近づく一定の回転を選び、画面入力を変えても同じ曲線を使う。

3.1〜4.12秒で接触重みを0から0.8へ上げ、以後は終端でも維持する。元の腕の動きが残る割合に応じて補正の強さを変え、手を上げる途中で頬を通り過ぎるのを防ぐ。旧作での頭の反射量は順に0.22・1・0.68。製品の[反射量](../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousGaze.cs)は1から接触重みの0.78倍を引く。顎に手を添えた姿勢では1から0.376に変わり、前傾と腕を下ろす姿勢では1を使う。

## 検証と再生成

リポジトリ直下で `node experiments/chappy-stage3d-motion/product/cinema/verify.mjs` を実行すると、モデルなしで3本の選択条件、役、範囲、姿勢の維持、瞳と顎の曲線を検査できる。

外部の制作モデルを使う場合は[W3と同じ入力](../author/README.md#再生成)を指定する。独立したUnityプロジェクトを準備し、旧撮影のEditorコードを共有する。旧作業一式を持っている場合の例を示す。

```powershell
$product = 'experiments/chappy-stage3d-motion/product'
$work = "$PWD/tmp/cinema-$([guid]::NewGuid())"
& "$product/author/sample.ps1" -Source tmp/chappy35-links -ExpressionSource tmp/chappy35-links -Work $work -PrepareOnly
& "$product/cinema/sample.ps1" -Work $work
node "$product/cinema/build.mjs" $work "$work/rebuilt"
node "$product/cinema/verify.mjs" $work "$work/rebuilt"
```

最後の2行の出力先を省くと、`build.mjs` は配布元の映画館3本を更新し、`verify.mjs` は配布元を腕の位置調整後の採取結果と照合する。Unity 2022.3.22f1で30 Hz、作品ごとに終端を含む751標本。3本の6,453キーを全2,253標本の時刻で補間した最大差は、回転0.008001度、腰0.01604 mm、表情0.000300、瞳0.000249、接触0.000123以内。これは制作上のキー削減の誤差。実入力合成後の見え方は製品経路の比較撮影で確認する。
