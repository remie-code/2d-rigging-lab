# 視覚の直感と黙る選択　Wave 4 独立レビュー

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [配信者と本人の合意](../../../cognition/visual-intuition-live.md) ／ [基盤](../../waves/visual-intuition-live/wave-1-completion.md) ／ [思考への接続](../../waves/visual-intuition-live/wave-2-completion.md) ／ [場の設定](../../waves/visual-intuition-live/wave-3-completion.md)

## 判定と再現条件

総合判定は**合格**。独立レビューは最大5巡のうち1巡、正式な差し戻しなし。計測とレビューの途中で時計のずれ、検出可能回数の集計、画像送信の説明を修正した。会話420件、観測・直感133件、計測の集計2件、**計555件成功**。失敗・スキップは各0件。実装担当と重複する試験は合算しない。追加の時計5条件、録画照合3本、長時間・対照の再生と実窓の測定は別集計。

専用ツリーの `apps/soul/agent` で Node.js v24.19.0 を使用。次のコマンドを独立に実行した。録画の再生にはローカルの実験用データが必要で、製品の起動経路には含まれない。

```powershell
$env:TEMP = $env:TMP = (Resolve-Path ../../../tmp).Path
$env:SOUL_WGC_FIXTURE = '0'
node --test src/cockpit/visual-thinking.test.mjs src/mind/fire-visual-intuition.test.mjs src/mind/fire-silence.test.mjs src/mind/fire-scheduler.test.mjs src/mind/speak-now.test.mjs src/mind/codex-session.test.mjs src/mind/llm-session.test.mjs src/mind/fire-orchestrator.test.mjs src/voice/speech-streamer.test.mjs
node --test "src/eyes/*.test.mjs" "src/visual-intuition/*.test.mjs" scripts/visual-intuition-metrics.test.mjs
node scripts/verify-visual-intuition.mjs
node --expose-gc scripts/visual-intuition-replay.mjs
node --expose-gc scripts/visual-intuition-replay.mjs --transfer
```

## A　録画再現と3時間相当の照合

[録画の照合](../../../../../apps/soul/agent/scripts/verify-visual-intuition.mjs)・[増分再生](../../../../../apps/soul/agent/scripts/visual-intuition-replay.mjs)・[集計](../../../../../apps/soul/agent/scripts/visual-intuition-metrics.mjs)を確認した。専用ツリーの `tmp/visual-intuition-live-wave4/` にある実装側の集計も照合した。

- `verify.log` と独立実行は一致。各5分、計9,000枚からアークナイツ25件中15件、エルデンリング44件中30件、エンドフィールド14件中10件を採用した。確定83件の起点・時刻・代表値・照合元・分類・倍率・判定を既存の録画方式と比較して一致した。
- `replay.json` はエルデンリングを同一窓扱いで36周、108,000 tick。確定1,619、照合1,618、期限切れ808、最後に810、重みが減った照合1,049。独立実行でも一致した。採用は最初の30分で39件、残り150分は増加なし。同じ5分を繰り返した結果で、実際の口数を予測できない。独立実行の照合時間は中央値11.43 ms、95パーセンタイル14.35 ms、最大16.26 ms。実装側の95パーセンタイルは14.21 ms。
- 5分刻みの開始時を含む37地点で、特徴量の容量が履歴件数 × 30枚 × 144区画 × 4バイトと一致。最大810件・13,996,800バイト。90分の無入力後に履歴・特徴量はゼロ。実装側の GC 後の RSS は開始時約84 MB、180分で約124 MB、失効後も約123 MB。検出器が持つ参照の解放を確認した。プロセス全体の使用量が元に戻ることや実時間での3時間運用は未確認。
- 別の合成再出現試験では60・75・90分後の実効回数が2・1.5・1、補正後の強さが14・16.73・20で、見送りから採用へ移った。90分後には直接の照合元も消えた。
- `transfer.json` は独立再実行と全項目が一致。3時間の履歴を残したまま別録画のアークナイツを同じ対象として続けると、共通の起点25件のうち、録画時刻331.3秒と349.0秒が既存の分類に入り、採用が15件から13件に減った。類似度は約0.382と0.409。追加1件はつなぎ目の0.6秒前に始まり、見送り。これは同じ窓で別の場面に移る際に慣れが強く作用し得る例。窓を変更したときは初期化する契約で、この対照とは条件が異なる。

## A・C　指定窓の実時間計測と時刻差の修正

[実窓の計測](../../../../../apps/soul/agent/scripts/wgc/visual-intuition-bench.mjs)・[観測](../../../../../apps/soul/agent/src/eyes/visual-observation.mjs)・[境界試験](../../../../../apps/soul/agent/src/eyes/visual-observation.test.mjs)を確認した。実窓は担当者が同一端末で順に測定し、レビューでは再撮影せず集計を照合した。再現コマンドは `node scripts/wgc/visual-intuition-bench.mjs`。日本語 OCR のある Windows で専用の合成窓を使う。対象のプロセスと窓の識別子を照合し、終了時にはヘルパーと試験窓を閉じる。

1. 修正前の `wgc.json` は直感 ON で OCR なし186枚、あり187枚。ヘルパー失敗は0件。追加の `wgc-diagnostic.json`（同コマンドに `--diagnose`）では、200回中16回の欠落すべてが WGC の撮影時刻が JS の時計より1〜7 ms進んだ場合に一致。最長31枚で、必要な33個の差分を作れなかった。
2. 時計の進みを片側16 msまで許容し、元の撮影時刻を保持する変更を妥当と判断した。遅れの上限、10秒と90秒の寿命、窓の失効規則を維持。計測の検出可能回数は連続34枚目から数えるよう改めた。
3. 独立の追加確認では `createVisualExperience` の仮想時計を100 msずつ進め、tick 43で上端の20×20画素を0から120へ変更した。tick を7で割った余りが1のときだけ撮影時刻を0・1・7・16・17 ms進めた。16 msまでは43・53・63の画像で1回だけ保留し、停止後に失効。17 msでは連続入力が途切れ保留なし。既存試験でも10秒経過時と窓失効時は棄却した。

`wgc-final.json` は1280×720の文字表示を80 msごとに変更。画像履歴は3枚・500 ms、通常応答用の画像要求は347 ms間隔で各58回。4条件を各20秒、順に1回ずつ測定した。全条件で撮影エラーは0件。

| 直感 | OCR | 通常画像の平均 / 95パーセンタイル (ms) | 観測成功 | OCR認識の平均 (ms) | Node / WGC のCPU時間 (ms) |
|---|---|---:|---:|---:|---:|
| OFF | OFF | 31.94 / 66.81 | — | — | 109 / 625 |
| ON | OFF | 32.92 / 68.34 | 200 / 200 | — | 298 / 1,828 |
| ON | ON | 36.92 / 70.69 | 200 / 200 | 698.55 | 484 / 2,281 |
| OFF | ON | 34.25 / 81.62 | — | 652.01 | 327 / 563 |

直感 ON の両条件で約10 Hz、欠落と飛びは0、検出可能167 tick。OCRなし・ありの順で異なる撮影時刻は198・194、隣接画像の画素に変化があった組は190・187。文字だけの変化では確定0件。OCR は両条件とも撮影20回・認識20回。CPU時間は各プロセスの累積で、OCR 子プロセスや GPU、OBS、ゲームを含まない。通常画像の要求から受領までを測った。各1回の短い測定から因果関係や、実際の声が出るまでの遅延は判定できない。

[大きな変化の試験](../../../../../apps/soul/agent/scripts/wgc/visual-intuition-ready.mjs)と `wgc-ready.json` も照合した。別途 `node scripts/wgc/visual-intuition-ready.mjs` で、5.5秒静止後に赤一色から白地に文字へ切り替えた。起点56、確定76、通知までの実測差は約2,006 ms。取り出した画像は56・69・73（最新から−1,729・−403・0 ms、各1024×576）。静止画の重複を除いたので確定時の tick と最新画像の tick は異なる。保留が有効な間に1回だけ取り出せて、停止後に失効した。ここでの `fired: 1` は保留の通知回数。実モデルへの問い合わせや発声は行っていない。

## B　同じ会話に残ることと黙る選択

[会話試験](../../../../../apps/soul/agent/src/cockpit/visual-thinking.test.mjs)の `game()` は、指定窓・耳・Decision の答え・会話モデル・再生・時計を模擬し、白黒の変化から実際の検出、保留、Cockpit サーバー、スケジューラ、Fire までを通す。画像の中身は tick 番号で、起点と順序を照合する。

| 場面 | 確認した境界 |
|---|---|
| 黙って見たあとで「あの攻撃さ」 | 43・53・63の画像と先行発言を渡して `intentional-silence`。次の入力は同じ会話キーで発言の差分だけ。初めて音声出力へ1回渡った。 |
| 本人の発話中に2回変化 | 43と63に開始。再生終了まで追加の問い合わせはなく、終了後に43・63・93の画像を一度に送る。最初の確定から3秒待ち、追加の2秒待ちはない。 |
| 自発OFF | 発声を促さずに画像を渡した。返った本文は `intuition-muted` になり、手動応答だけが発声した。 |
| 相槌を見送る | 最初の相槌を本人が見送り、0.5秒後の相槌には応じた。発話後の8秒制限を沈黙で始めない。 |
| 静かな画面 | 配信の通常設定、乱数0で、6.3秒の直感に黙った後も開始45秒で従来の沈黙タイマーが作動した。満期に処理中なら従来どおり次の周期を待つ。 |

この5件は画像・会話の受け渡しと発話制御の確認。モデルが画像を覚えたり「あの攻撃さ」の指す出来事を理解したりできたかは本人評価に残る。別の既存試験で先行思考中の発言に対する350 msの待ちを確認したが、この時間は試験時計で与えた値。

## 導入と本人確認

[準備画面と指定窓](../../../../../apps/soul/README.md)・[WGC のビルドと配置](../../../../../apps/soul/agent/native/wgc/README.md)・[本番起動時の接続](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)を照合した。

1. 場を閉じ、Cockpit を終了してから、起動するツリーと同じ版の WGC ヘルパーを用意する。Windows x64・D3D11・Node.js 24 と Agent の依存を使用する。ソースからは VS 2022 の C++ 開発環境と Windows SDK で `apps/soul/agent/native/wgc/build.cmd` を実行する。配布物は SHA256 を照合し、同じ相対位置の `dist/soul-wgc.exe` に置く。通常 JPEG の単独確認だけでは観測用の白黒画像対応は確かめられない。
2. ルートで `npm run cockpit --prefix apps/soul/agent` を実行する。ロールと会話用リソース、体ありなら接続 URL も準備する。配信と Discord で設定は別々に保存され、両方とも直感の既定は ON。**通常画像1枚・OCR OFF・自発 OFF でも、気になったときには指定窓の画像がモデルに送られる。** 本人の確認時は共有可能な試験窓を選び、配信開始または VC 参加後に「ログ」の「直感」で起点と結果を確認する。画像そのものは既存の画像ログの扱いに従う。
3. 同じ動きの繰り返し、本人の発話中、しばらく静かな画面を試す。黙ったあとで「あの攻撃さ」と話しかけ、共有感・返事までの間・口数・慣れを二人で確認する。直感だけを止めるときは場別に OFF、通常撮影や OCR も止めるなら見る窓を解除する。

本レビューは既存の配信、ゲーム、実際の Discord 接続、個人の設定を使用していない。本人との会話、実機の音声入力・再生を含む応答時間、ゲームや配信と同時に長時間運用した際の負荷と印象は未確認。
