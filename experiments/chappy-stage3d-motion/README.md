# チャッピー 3D演技の制作原本と再撮影

製品用の演技を作るときは [制作ガイド](product/AUTHORING.md) から始める。[手を振る演技への2D版の追加](product/extensions/README.md) と [Remie v1.8 振袖での体格差の検証](product/retarget/README.md) は通常の登録先を使わずに試せる。

## W0の制作原本

[移行試作](../../discussion/ai-cohost/experiments/stage3d-motion-continuity.md) と [発話・待機・映画館の比較](../../discussion/ai-cohost/experiments/stage3d-neutral-gaze.md) のオフライン再現用。以下は試作当時の固定演技と画角である。採用した見え方とその後の方針は [姿勢の引き継ぎ](../../discussion/ai-cohost/architecture/stage3d-motion-continuity.md) と [待機・視線](../../discussion/ai-cohost/architecture/stage3d-neutral-gaze.md)、発話番号と2Dの対応は [catalog](catalog/README.md) を参照。

## モデルなしで確認する

リポジトリ直下から実行。保全時は Windows、Python 3.11、NumPy 2.4.6。入力はこのディレクトリと、リポジトリ内の [2D待機](../../apps/runtime-player/assets/neutral-motions/) の `screen-read.json` と `follow-line.json`。Unity・外部動画・旧作業フォルダは不要。

```powershell
python -X utf8 experiments/chappy-stage3d-motion/prepare_inputs.py
node experiments/chappy-stage3d-motion/catalog/verify.mjs
```

[prepare_inputs.py](prepare_inputs.py) は一時ディレクトリで演技を再生成する。撮影入口・キュー・列数・有限値・尺・反応数を確認し、旧 `tmp/chappy35-links/` で使った58ファイルの [SHA-256](expected.json) と照合する。テキストはUTF-8でBOMを除き、改行をLFに揃える。浮動小数点やJSONの表現まで比較するので、差があれば先に実行環境と入力の版を確認する。

- 発話は40 fps、52本で計11,148フレーム。元の `astra-63-library/catalog.json` から台詞・見出し・開始時刻（秒）・尺（ms）等を、`videos/NN/mouth.json` から開口量を [timing.json](suite/timing.json) に抽出した。音声は含まない。
- 01〜46、51、52は [act.py](suite/act.py) の `keys` 順の29列と母音AIUEOの5列を生成。[LibraryFilm.cs](LibraryFilm.cs) が基準姿勢、呼吸、接地、表情、髪の揺れを加える。47・48・50は [WryTrio.cs](WryTrio.cs)、49は [Deflated.cs](Deflated.cs) に演技と表情のタイミングがある。旧 `wry/build.py` と `take49/make.py` の母音処理を [lips.py](suite/lips.py) にまとめ、保存した `takeNN/lips.txt` とも照合する。試作用の口パクと発話19の笑いは、それぞれ実運用の口形合成、移行試験のE3と区別する。
- 視線は旧 `visual-intuition` の3録画から [run.py](gaze/run.py) に必要な `analysis.json` の `frames[].scores` のみを保存した。順にアークナイツ・エルデンリング・エンドフィールド、録画先頭から24・94・198秒、配信上324・3804・898秒。各 `gaze/{0,1,2}/scores.json` は100 ms×250行、1行16×9区画の左上から行優先。採用した11・19・9回の時刻・位置・強さを `clips.js`、30 fps×750行の瞳XY・頭の縦横を各 `data.txt` に戻す。録画から区画スコアを作る前段は別実験。
- 照合する残り2件は発話の比較ページと、2D待機用の `neutral/paper.jobs.json`。初回の [Read.cs](Read.cs) と2D比較には呼吸が残る。後の [Stay.cs](Stay.cs) の `StillPose` は周期的な呼吸をゼロにした。

## 外部入力を用意して撮影する

出力先は毎回空の新規パスを使う。次の `$repo` は表情対応版 `b11eb3daff49e7aa3e18a5fe913cb8aa8236483f` の作業ツリー。保全時の `SwingDriver.cs`、`ExpressionDriver.cs`、`ExpressionResponse.cs` と一致する。依存するローカルパッケージは `packages/stage3d-format` と `packages/stage3d-exporter`。

`$source` は専用Exporterの35-lite（t19）出力。必要なのは `Unity/Assets/Chappy/Chappy32.prefab` を含む素材一式、`Unity/Packages/jp.lilxyzw.liltoon`、同階層のmanifest、ProjectSettings、追加3役（Startled・WrySmile・MouthFlat）を含む22役の `runtime/model.stage3d.json`。対応するbundleのSHA-256は `28d2b144af622287b3c74e08d876c0709a2656f624e369a782d7bc1e4cb81c41`。登録済みの19役設定とbundleだけでは再撮影できない。

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'D:/external/stage3d-expressions'
$source = 'D:/external/35-lite'
$out = "$PWD/tmp/chappy-recapture-$([guid]::NewGuid())"
python -X utf8 experiments/chappy-stage3d-motion/prepare_inputs.py --output $out
if ($LASTEXITCODE) { throw 'Input verification failed' }
$face = "$repo/apps/player-3d/Unity/Assets/Stage/Motion/Face"
Copy-Item "$face/ExpressionDriver.cs","$face/ExpressionResponse.cs" $out
& "$out/prepare.ps1" -Repository $repo -Source $source

$unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
$methods = 'Links','LibraryFilm','Deflated','WryTrio','NeutralRead','StayFilm','GazeFilm','LevelFilm','ScreenFilm','AudienceFilm'
foreach ($method in $methods) {
  $arguments = @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',('"{0}/Unity"' -f $out),'-executeMethod',"Act34.$method",'-logFile',('"{0}/{1}.log"' -f $out,$method))
  $process = Start-Process -FilePath $unity -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($process.ExitCode) { throw "See $out/$method.log" }
}
```

[prepare.ps1](prepare.ps1) は直下のC#を一括で `Unity/Assets/Editor` に置く。撮影は必要なメソッドだけを順に起動し、GPUを使う。各メソッドが終了処理を持つ。作業先の `done` は再撮影を省略するため、古い出力と混ぜない。

| Act34のメソッド | 出力と比較条件 |
|---|---|
| Links | 30 fps、各360枚。冒頭の馴染ませ36枚を除き108フレームで引き継ぐ。`links/1`〜`6` が共通版、`7` が考え込み→E3の個別調整。p配信、f全身、s斜め65度。手首と足首はログのgrip・feet（mm）で確認 |
| LibraryFilm・Deflated・WryTrio | 順に共通48本、49、47・48・50。`suite/NN` または `takeNN` の p正面、q斜め43度、s側面、f全身 |
| NeutralRead・StayFilm | 30 fps、`neutral/A〜D` は24秒、`stay/A〜C` は32秒。p正面、q斜め47度。後者は腕を下ろす・前傾・顎に手の3姿勢から26秒で発話19へ移る |
| GazeFilm・LevelFilm | 各25秒。初回と顔・瞳の高さB/C/D。旧GazeFilm最終稿は0番だけの撮り直し用だったため、3作品を出し、0番の角度−29度を維持して1・2番をLevelFilmと同じ正面に戻した。完了名は旧muxに合わせて `angled` から `finished` に統一。1・2番の初回画角は復元上の推定 |
| ScreenFilm・AudienceFilm | `gaze/levels/cinema` に前傾、同 `others` に顎に手・腕を下ろす。左の基準Cの正面はLevelFilmの `0C/1C/2C`、右は映画館版。横は各メソッドが両案を出力 |

振り向き・5演技・笑い・個別移行の旧単体撮影には `Film`、`Five`、`Laugh`、`Bridge` を使う。E1の冒頭240枚は `five/E`、個別移行の冒頭108枚は `five/D`。旧t18（33-lite）の表情対応の外し方と01の横並びだけを作る短いコマンドは [移行試作の再現手順](../../discussion/ai-cohost/experiments/stage3d-motion-continuity.md#再現入力と撮影) を参照。

## 比較映像を組み直す

以下は撮影後の出力先で実行する。Windows版FFmpeg・ffprobe（libx264、drawtext、メイリオ太字）を使う。対象ごとに必要な行だけ選ぶ。生成先の同名動画は上書きされる。

```powershell
$library = 'D:/external/astra-63-library'
$replays = 'D:/external/visual-intuition'
Push-Location $out
try {
  python -X utf8 suite/render.py "$library/astra-63-comparisons.zip"
  # 2D待機を重ねる場合のみ、手元のElectronで実行
  electron neutral/paper.cjs $library
  foreach ($dir in 'links','neutral','stay','gaze/levels','gaze/levels/cinema') {
    Push-Location $dir
    try { python -X utf8 mux.py } finally { Pop-Location }
  }
  # 録画を並べる場合のみ実行
  Push-Location gaze
  try { python -X utf8 mux.py $replays } finally { Pop-Location }
} finally { Pop-Location }
```

- `links/index.html` の01で個別調整Cと共通版を配信・全身・斜めで比較できる。3.6秒の手、4.07秒の表情を見る。旧モデルも撮った場合は `links` で `python -X utf8 mux.py --old D:/external/t18/links` を使う。
- `suite/index.html` は52本の胸上・配信サイズ・腰上拡大・3D多方向。2Dは元ZIP内の `videos/NN/comparison.mp4` の右側と音声。保全時に全52件で旧 `ref.mp4` と一致した。ZIPのSHA-256は `664bf4c9edcadbc0cbb6a8cc759751d00293f5addfa01bfe820f922352d54b2d`。旧合成の切り抜きを使い、CPUで符号化し、05・19の末尾の余白も含め各動画を指定尺で切る。単体は `--take 49`、待機用の音声だけ準備する場合は `--take 19 --refs-only` を追加する。
- `neutral/index.html` と `stay/index.html` は3Dだけでも比較可能。2D待機の比較を加えるときだけ、当時の信頼できる2Dレンダラーの `bundle.js`、`model.bin`、`page.html` を `$library` に用意する。19の参照映像がなければ待機から笑いへの比較は無音になる。
- `gaze/levels/cinema/others/index.html` で3姿勢の正面・横を確認する。初回のゲーム画面との同期再生と各ページからの録画リンクに限り、`$replays/{arknights,elden,endfield}/replay.mp4` の元録画が必要。反応位置の印は視線の実測値を示さない。

モデル、SDK、録画、音声、動画、画像、Unityプロジェクトと実行バイナリは同梱しない。保全時には入力の再生成と、旧連番画像を使った発話05・12・49の4画角の合成、フレーム数・fps・音声尺を確認した。ほかの6つの `mux.py` は1枚ずつの仮素材で標準経路の出力を確認した。Unityでの再撮影、残りの映像の全尺合成、旧モデルとの比較、2D待機の描画とブラウザでの見え方は未確認。
