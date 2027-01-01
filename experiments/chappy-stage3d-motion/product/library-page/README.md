# チャッピーの発話演技を比較する

Chrome で `tmp/chappy-w5-d/review/index.html` を開く。左が旧試作、右が製品版。左右の同じコマを無音の動画1本に収めている。サーバーは不要。モデル、録画、動画、確認画像と生成後の HTML はローカルの作業先だけで扱う。

- 番号、演技名、演技 ID、クリップ ID で検索できる。空白区切りで複数条件を指定でき、種類や注視先でも絞り込める。URL の末尾を `index.html#45` にすると、考え込みから開く。
- 映像かスペースキーで停止・再生、左右キーで1コマずつ移動する。1コマは25ミリ秒で、番号は0始まり。時刻付きのボタンで各演技の見どころに移って停止する。正面・側面90°・全身に切り替えても、コマ位置・速度・停止状態を保つ。細部は「動画を開く」で拡大できる。
- 最初は1本ずつ繰り返す。「連続再生」で現在の検索結果を順に再生する。演技を選び直すとその先頭から始まる。

## 本数と対応

[カタログ](../../catalog/takes.json) の演技 ID は44種、クリップ ID は52種。演技 ID と注視先の組み合わせは63組ある。20・34・36〜38・47〜52 の11本はゲームと視聴者が同じクリップを共有する。撮影は各クリップにつき先頭の注視先で1回。注視先で絞ると該当する組だけを数え、画面の説明にはそのクリップを使う全注視先を残す。題名と種類は [旧試作の一覧](../../suite/timing.json) と同じ番号で引く。

47本の比較元は旧発話試作。10（振り向き B）、11（前傾 B）、19（笑い E3）、34（驚き C）、45（考え込み D）は移行試作で採用した演技を比較元とし、19 は400コマ、ほか4本は320コマで撮り直した。47（苦笑）は旧発話試作と共通の292コマ。製品版には待機からの引き継ぎや瞬きも入る。版ごとの入力や撮影条件は [比較撮影](../library-capture/README.md) を参照。

## 再現手順

Windows、Python 3.11、FFmpeg 8.1（libx264 と drawtext）、ffprobe、メイリオ太字を使う。ブラウザ検証には Chrome と `apps/editor` の Playwright を使う。比較撮影とその検証を終えてからリポジトリ直下で実行する。入力は `frames/01/legacy/000p.jpg` など各番号・各版の連番と完了印 `done`。正面 p と側面 s は各832×880、全身 f は576×1008。各画角とも左右それぞれ計11,744コマ、40 fps。

```powershell
$work = "$PWD/tmp/chappy-w5-d"
$page = 'experiments/chappy-stage3d-motion/product/library-page'
python -B -X utf8 "$page/render.py" $work
if ($LASTEXITCODE) { throw 'Encoding failed' }
python -B -X utf8 "$page/sheets.py" $work
if ($LASTEXITCODE) { throw 'Sheet generation failed' }
node "$page/verify.mjs" $work
```

1. [render.py](render.py) は CPU で左右を合成し、上端に60ピクセルの版名を追加する。H.264 の156本を `review/01-p.mp4` などに書き、各動画のストリーム数・形式・解像度・速度・尺・コマ数を検査してからページを生成する。ソース側の [index.html](index.html) はデータ挿入前のテンプレート。
2. [sheets.py](sheets.py) は見どころと同じコマを各 MP4 から原寸で `encode/frames/01-p.png` などに切り出し、画角別に8本ずつ（最後は4本）を並べた21枚を `encode/sheets/01-08-p.png` などに保存する。見どころは姿勢や表情を確認しやすいコマを手で選んだもの。
3. [verify.mjs](verify.mjs) はローカルページを Chrome で開く。全動画で見どころ、1コマ先、元のコマを表示し、ブラウザが描画した時刻を `requestVideoFrameCallback` で照合する。検索、絞り込み、速度、連続再生、表示幅も確認し、画面例を `encode/screens` に保存する。

上の手順は同名の出力を更新する。特定の番号だけ差し替える場合は `render.py` と `sheets.py` に `--take 10 --take 19` のように指定する。後者はその番号を含む一覧全体を作り直す。既存動画を検査して HTML だけを再生成する場合は `render.py` に `--page-only` を付ける。撮影途中は `render.py` に `--take 1 --preview` のように撮影済みの番号を指定し、`verify.mjs` にも `--preview` を付ける。最終検証では両方の `--preview` を外す。
