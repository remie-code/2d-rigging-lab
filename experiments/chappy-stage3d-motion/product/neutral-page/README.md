# チャッピーの視線と3分間の待機を比較する

`tmp/chappy-w4-d/review/index.html` をChromeで直接開く。最初にアークナイツを再生する。映像は無音。比較する演技とゲームを1本の動画に収めている。ゲーム画面の表示を変えても再生位置は動かない。正面・側面・2Dの切り替えでも同じ時刻から続く。

- 「3D 正面」「3D 側面」は左が旧映画館版、右が製品版。アークナイツは正面側が−29°、側面が45°。エルデンリングとエンドフィールドは0°と74°。画面なしで指先や瞳を見るには「ゲーム画面」をオフにする。
- 「2D 視線比較」は同じ時刻の2Dを視線連動オフ・オンの順に表示する。「変化点」をオンにすると、入力に採用された画面の位置を約0.75秒間、円で示す。初期表示では印を消している。円は瞳の実測位置や注目対象の推定結果を表さない。「変化」の時刻ボタンは採用から9コマ後で停止する。アークナイツは11.30秒の瞳と、12.00秒の顔の向きを続けて確認できる。
- 「3D　3分間の連続待機」は製品版の配信画角。撮影に使った文脈、姿勢、仕草を横に表示する。下の時刻で36秒ごとの文脈へ、一覧の時刻で個別の変化へ移る。姿勢の切り替わりでは、入力が変わった時点から身体が動き始める。
- 映像のクリックかスペースキーで停止・再開、左右キーで1コマずつ移動する。速度は1倍、0.5倍、0.25倍。0始まりのコマ番号も併記する。

## 再現

Windows、Python 3.11、FFmpeg 8.1（libx264、drawtext）、ffprobe、メイリオ太字を使用する。ブラウザ検証にはChromeと `apps/editor` のPlaywrightを使う。リポジトリ直下で実行する。

1. [3D撮影と親からの入力](../neutral-capture/README.md) と [2D撮影](../gaze-2d/capture.cjs) を完了する。作業先の `frames/game-{0,1,2}/{legacy,product}/` に正面側の `0000p.jpg` と側面の `0000s.jpg` から各750枚、`frames/continuous/product/` に正面の5,400枚、各ディレクトリに完了を示す `done` を置く。
2. 同じ作業先の `inputs/` に2D映像 `2d-{0,1,2}.mp4`（各1248×660、30 fps、750枚、左OFF・右ON）、`gaze-{0,1,2}.json`、`continuous.json`、`continuous-context.json` を用意する。連続映像の解説は[収録時の待機データ](../../../../apps/runtime-player/assets/stage3d-motions/neutral/)の説明と入力に基づく。
3. [視線試作](../../../../discussion/ai-cohost/experiments/stage3d-neutral-gaze.md) のローカル録画を使用する。既定の参照先は `tmp/visual-intuition/apps/soul/experiments/visual-intuition/tmp/{arknights,elden,endfield}/replay.mp4`。別の場所を使う場合は `render.py` に `--replays <3作品の親ディレクトリ>` を渡す。

```powershell
$work = "$PWD/tmp/chappy-w4-d"
$page = 'experiments/chappy-stage3d-motion/product/neutral-page'
python -B -X utf8 "$page/render.py" $work
if ($LASTEXITCODE) { throw 'Encoding failed' }
node "$page/verify.mjs" $work
```

録画は先頭から24・94・198秒後を起点とし、従来と同じ左124・上12から712×400のゲーム範囲を切り出す。左右の下端には元配信で重ねたアバターの一部も残る。録画は10 fpsのため、各コマを3回ずつ使う。9本の比較と3分待機をCPUでH.264に変換し、無音、解像度、30 fps、尺とコマ数を検査する。`review` の同名動画とページを上書きする。録画、モデル、動画、確認画像はローカルの作業先だけで扱う。ゲーム画面を非表示にしてもMP4には録画が含まれる。

撮影中の確認は `render.py` に例として `--movie game-0-p --preview` を追加する。既存の動画を再検査してページだけ再生成するときは `--page-only` を使う。`--preview` を外した最終生成では10本すべてを必須とする。

顎の接触を調整して `-ChinTake chin-final` で別撮りしたときは、次の形で2本だけを再合成できる。保全したW4作業先では `frames/game-0/chin-final/` が調整版。最初の撮影は `frames/game-0/product/` に残り、`--chin-variant` を省いて同じ2本を再生成すると戻せる。新規の作業先に確定済みの待機データから全件撮り直す場合は、通常の `product` だけで足りる。

```powershell
python -B -X utf8 "$page/render.py" $work --movie game-0-p --movie game-0-s --chin-variant chin-final
```

`verify.mjs` は各比較の同一時刻での表示切替、前後のコマ、速度、シーク、連続待機の21変更点と仕草の有無を確認する。ブラウザが表示したコマは `requestVideoFrameCallback` の時刻で検証する。確認画像は `$work/encode/screens` に保存する。表示確認用に一部だけ生成したページを検査する場合のみ `--preview` を付ける。
