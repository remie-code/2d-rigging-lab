# W4 画面変化に対する2Dの反応

左が視線連動OFF、右がON。アークナイツ、エルデンリング、エンドフィールドの順で各25秒、30fps、1248×660、無音。印は付けない。配信用の通常スロット、観測サービス、OBSは使わない。

## パラメータを再生する

リポジトリ直下で実行する。`$astra` は手元のr844に合わせる。元の16×9スコアからSoulで視線指示を作り、Player側の実モデルの割り当てと自律フレーム生成を通す。両側の時計、乱数、待機文脈（game / normal / neither）をそろえ、60Hzの偶数フレームを採用する。瞳と顔の縦横4軸以外と舞台の位置・倍率に差があれば試験が失敗する。

```powershell
$astra = 'C:/workspace/remie/rigging/astra-chan'
$scripts = 'experiments/chappy-stage3d-motion/product/gaze-2d'
node apps/soul/agent/scripts/replay-stage3d-gaze.mjs
$inputs = (Resolve-Path tmp/chappy-w4-d/inputs).Path
$env:SCREEN_GAZE_INPUTS = $inputs
$env:NEUTRAL_MOTION_MODEL_JSON = "$astra/exports/astra-chan-runtime/runtime/model.json"
Push-Location apps/runtime-player
try {
  ..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts screen-gaze.test.ts screen-gaze-comparison.test.ts
} finally { Pop-Location }
```

## 左右を同時に描画する

Node 24、インストール済みのローカル依存、WebGL2、FFmpegのlibx264、ffprobeを使用。次の手順はGPU使用枠を確保してから実行する。既存の信頼できるW0の `bundle.js`、`model.bin`、`page.html` がある場合はそのディレクトリを `$library` とし、`prepare.cjs` は省略できる。初回収録ではこのW0描画環境を使用した。再生成は同じr844の作業用モデルを読み込み、リポジトリ内の評価・描画処理を使う。

```powershell
$library = "$PWD/tmp/2d-renderer-$([guid]::NewGuid())"
node "$scripts/prepare.cjs" "$astra/workspace" $library
if ($LASTEXITCODE) { throw 'Renderer preparation failed' }
$output = (New-Item -ItemType Directory "$PWD/tmp/2d-gaze-$([guid]::NewGuid())").FullName
Copy-Item "$inputs/2d.jobs.json" $output
& .\apps\runtime-player\node_modules\electron\dist\electron.exe "$scripts/capture.cjs" $library $output
```

非表示のElectronで描画する。復帰後も描画が続く場合は `$output/2d.log` の末尾が `DONE` になってから確認する。既存動画は上書きしない。初回の出力は `tmp/chappy-w4-d/inputs/2d-{0,1,2}.mp4`。作業用モデル、書き出し済みモデル、生成物はローカルに保つ。

```powershell
foreach ($id in 0,1,2) {
  ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,duration -of json "$output/2d-$id.mp4"
}
```

アークナイツの11.00秒は右上から左下への切り替わり。11.30秒は目が先に左下を向き、顔は以前の右上に残る。12.00秒で顔も左下に寄る。視線先が何を意味するかは判定しない。
