# 録画と日記本文の照合

[実測と制約](../../../../../discussion/ai-cohost/implementation/waves/long-term-intuition/wave-2-b.md) ／ [入力区間](../stimuli/clips.json) ／ [記憶の時点](../memory/README.md)

試作のルート `apps/soul/experiments/long-term-intuition` で実行する。公開モデル取得とローカル推論は別の手順。Git対象外の `tmp/` には日記、発言、ベクトル、照合結果が含まれる。ディレクトリをそのまま配信しない。

## 初回の準備

Windows、Node.js 24、Python 3.11。E5用にNumPy 2.4.6、ONNX Runtime 1.23.2、tokenizers 0.22.1 を使用。次はNumPyが入っている環境に、必要な2つのバイナリだけを試作内に置く例。既存のモデルとパッケージがある場合は不要。

```powershell
$folder = "tmp/matching/model"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
python -m pip install --only-binary=:all: --no-deps --target tmp/matching/deps onnxruntime==1.23.2 tokenizers==0.22.1
$url = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78"
curl.exe -fLsS "$url/tokenizer.json" -o "$folder/tokenizer.json"
curl.exe -fLsS "$url/onnx/model_quantized.onnx" -o "$folder/model_quantized.onnx"
```

## 再計算

Wave 1 の各録画の `manifest.json` と `replay.mp4`、Wave 2 A の各時点の `*-experiences.json` と出典の `<snapshot>.json` が必要。照合の前に `matching/vision/` の手順で `tmp/vision/{frames,texts}.json` と各 `.f32` を作る。映像と日記を変えなければ再利用できる。E5はファイルのハッシュを確認し、各本文と発言を独立に推論する。保存済みの `tmp/matching/e5.json` と `e5.f32` は同じ本文・発言に再利用できる。

```powershell
python -B matching/embed.py
python -B matching/score.py
python -B matching/verify.py
python -B matching/test_score.py
node --test matching/read.test.mjs
```

`score.py` は `words.mjs` を呼び、語の集合を再生成する。GPUは使わない。実データ検査は通常のPythonで実行し、アサーションを無効にする `-O` は指定しない。

## 後続から読む

`tmp/matching/<clipId>/<snapshot>.json` は `{clipId, snapshot, commit, results}`。同じ版の `tmp/memory/<clipId>/<snapshot>-experiences.json` にある `id` で表示用抜粋、前後の位置、出典を引く。別時点の同名ファイルを参照しない。

発生制御からは `loadPair` で二時点をまとめて読む。[Wave 3 の計測と注意点](../../../../../discussion/ai-cohost/implementation/waves/long-term-intuition/wave-3-b.md)。

```js
import { loadPair } from './matching/load.mjs'
const pair = await loadPair('elden', 'combined', 'sequence', 'month-earlier')
// pair.earlier.rows と pair.recent.rows は読み取り専用
```

返り値の `method`、`grain`、`basis` は指定条件。`earlier` が一か月前、`recent` が配信前日で、各々に `clipId`、`snapshot`、`commit`、`rows` がある。各行の `zeroVariance` は採用基準の分散がゼロの場合に真。複合では両方がゼロの場合だけ真。候補数0とは分けて扱う。`speechKey` は同じ録画内でNFKC正規化後の文が初めて現れた発言番号。`frameKey` は現在の類似画面区間の先頭ms。未使用のキーは null。0は有効な値。

読込と条件別の結果は同一プロセス内で共有する。データを再生成したらサーバーを再起動するか、`createPairLoader()` で新しい読込関数を作る。単体試験は `node --test matching/load.test.mjs matching/read.test.mjs`、端末内の全条件の確認は `node matching/verify-load.mjs`。

単独の結果ファイルをそのまま確認する場合は、次の低水準の読み出しも使える。

```js
import { timeline } from './matching/read.mjs'
for (const row of timeline(data, 'combined', 'sequence', 'month-earlier')) {
  const best = row.candidates[0] // undefined なら候補なし
}
```

- `method` は lexical（発言の語）、semantic（発言の意味）、visual（ゲーム画面）、combined（発言の意味＋画面）。`grain` は moment、sequence、episode。時刻順。timeMs、frameMs は録画区間の先頭を0とする。speechIndex は `manifest.speech` の0始まり。未使用の刺激の欄は null。
- `candidates` は上位30経験、同じ experienceId ごとに最大3件。各候補の `id` は本文の単位、`experienceId` は再話や近接した箇所の集約用。`raw` は単独方式の類似度、`score` はその時点の母集団での標準得点。複合は `raw.semantic`、`raw.visual`、`z.semantic`、`z.visual` から追える。発言未採用区間の発言方式の行は作らない。語の一致がない場合は行を残し候補を空にする。
- 第4引数は `snapshot`（既定、各版で標準化）または `month-earlier`（両版とも一か月前の分布で標準化）。各行の `stats` がその版、`earlierStats` が一か月前の平均と母標準偏差。複合だけ semantic と visual がそれぞれ持つ。母標準偏差0の成分は0。一か月前基準に切り替えた際、単独方式は元スコアから換算し、複合は全件から再選出済みの `earlierCandidates` を使う。校正の違いで同じ経験の順位が変わり得る。
- 判断用の行には該当時点で使える刺激だけを含める。タイムライン全体の上位値・分位点や、別の配信後に得た母集団から閾値を逆算しない。語の一致は疎で得点の幅が他方式と大きく異なるため、一律の閾値で発生件数を解釈する際には注意が要る。
