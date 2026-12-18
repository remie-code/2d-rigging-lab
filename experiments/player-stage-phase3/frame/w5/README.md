# Wave 5　描画・送信・受信を同じ時間帯で数える

同じ Windows セッションの [常駐受信機](../w4/README.md) と隔離版 Player を使う。[測定の入口](measure.mjs) は受信機の起動と記録の読取り、[集計](analyze.mjs) は CSV と QPC 区間からの計算を担当する。CPU・メモリ・GPU は [別プロセスの負荷測定](load/README.md) で同じ区間を使う。通常の Spout 設定や名簿は変更しない。

## 確認方法

リポジトリ直下で次を実行する。GPU や Player は起動しない。

```powershell
node --test experiments/player-stage-phase3/frame/w5/analyze.test.mjs experiments/player-stage-phase3/frame/w5/measure.test.mjs
node --test experiments/player-stage-phase3/frame/w5/load.test.mjs
```

GPU での実行は専用の測定枠を取った Stage 担当が [Stage の実行スクリプト](../../stage/w5.mjs) で行う。本人3D単独・相方2D併用、本人2D単独・Browser併用などは別の試行に分ける。1080×1920 画素と論理1620×1920・出力1080×1280画素の比較でも、各試行中に枠や画素数を変更しない。切替時間は `switch-dual` で別に測る。Unity の固定姿勢を有効にする `STAGE_TEST_CAPTURE_DIR` は設定しない。

1. 新規の専用試験ディレクトリを Stage ごとに作る。[隔離版の2D送信ヘルパー](../../../../apps/runtime-player/native/spout2/sender.cpp) には `STAGE_TEST_2D_FRAME_TIMES=<絶対パス>/twod`、[Unity](../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageEvidence.cs) には `STAGE_TEST_FRAME_TIMES=<絶対パス>/unity` を子の環境変数で渡す。ファイル名にプロセス ID が付く。実測時に確認した子の PID を使い、ファイル名の時刻や列挙順から選ばない。[起動中の PID 照合](../../stage/w5-metrics.mjs) も参照。
2. Stage ごとに `await startMeasurement({name,width,height,record})` を呼ぶ。出力画素寸法を渡し、`name` は実行ごとに `RiggingLab-Stage-test-<UUID v4>` を生成する。戻り値の `pid` は負荷測定の受信機として渡す。証跡は `directory` が示す `frame/w4/local/run-*/` の `monitor.json`、`monitor.jsonl`、`polls.csv` に残る。
3. [再生入力](../../stage/w5-input.mjs) と受信を安定させる。例として5秒以上の準備時間を取り、各モニターに続けて `mark("start")` を送る。主モニターの開始時刻から30秒を切り出す場合、約30.25秒待ってから全台に `mark("end")` を送り、さらに数百 ms 以上受信してから停止する。全画素取得の `capture` は準備中または終了マークの後だけにする。監視開始時の自動撮影3回や初回の透明黒も準備中に終える。
4. `await stream.stop()` で受信を止め、Player 終了後に送信名の解放を確認する。正常終了して初めて全記録が揃う。主モニターで `const window = measurementWindow({directory: primary.directory, durationMs: 30000})` を求める。相方、負荷計測にもこの `{ startTick, endTick, frequency }` をそのまま使う。
5. 各モニターについて `analyzeRun({directory, name, width, height, senderCsv, renderCsv, window})` を実行する。パスは絶対パス。3D は同じ場所の `unity.<pid>.sender.csv` と `unity.<pid>.render.csv` の組、2D は `twod.<pid>.sender.csv` だけで `renderCsv` は省略する。保存記録のみの検算にも同じ関数を使える。CSV 本文を直接渡す `analyze` は計算の単体試験用で、受信機の実名・画像やマークの検証は含まない。

## 採用条件と測定境界

- QPC は各プロセスが Windows の `QueryPerformanceCounter` で読む単調時計。分母は指定秒数で、開始を含み終了を含まない。遅れて届いた終了マークで測定時間を延ばさない。相方の開始マークは主から±250 ms 以内、各終了マークは固定区間の末尾以降とする。
- 取得、送信、3D 描画にはすべて開始前と終了以降の記録が必要。受信ログにも区間の前後に画像が必要。試行全体で各 CSV の列・QPC 周波数・時刻の昇順、送信連番が1から連続することと `dropped=0` を確認する。開始前・終了以降の送信は fps の分母にも分子にも含めない。区間外の初期化・終了に伴う Unity の出力 OFF は許容する。
- 測定中の再接続、送信名・寸法の不一致、不在、透明黒、全画素保存、Unity の出力停止・プレビュー表示状態の変更を拒否する。16×24 点のサンプルが区間中に一度も変化しない場合も不採用にする。サンプル変化時は直前の取得と今回の取得の間に転送完了が必要。異なるログの混入を検出する補助検査であり、CSV の時刻だけでモデルや所有者は特定できない。
- 3D 描画は Unity が描画命令を出し終えた時刻。送信は GPU 転送完了後、共有テクスチャの mutex 解放前の時刻。受信は同じ mutex の獲得直後の時刻。いずれも Windows の生の QPC と周波数を使う。2D の `rendered` は `null` とし、別途 Stage や Browser の診断記録を参照する。

## 数値の読み方

- 区間内の各取得には、その時刻以前に完了した区間内の最新の送信番号を割り当てる。同じ番号の最初の取得だけを受信として数える。`pollCount` は全取得数で、`carryInPolls` は区間内最初の送信より前の取得数、`duplicatePolls` は同じ番号の再取得数。SDK のカウンターや画像の変化回数は fps の計算に使わない。
- `sent`、`received`、`rendered` はそれぞれ件数・fps・隣接間隔 `intervalMs` を返す。`startGapMs` と `endGapMs` は開始から最初の記録、最後の記録から終了までの時間。両端を隣接間隔の分布から分け、停止が端に寄る場合も長さを残す。`maxPollGapMs` は測定両端の空白を含めた受信機の最大取得間隔。
- `acquisitionMs` は転送完了から初回取得までの時間。受信機の約3 ms の待機や CPU の実行待ちも含む。入力から画面表示までの時間や OBS での遅延は測定していない。分布は ms 単位、中央値は偶数件なら中央2値の平均、p95・p99 は昇順の件数×割合を切り上げた順位、最大値は max。間隔が取れない1件だけの系列は `intervalMs=null`。
- `coverage` は区間内の一意な受信数を送信数で割った値。`missed` は区間内に取得できなかった送信数。内訳は後続の送信に置き換わった `superseded` と、最終取得後に最後の送信が残った場合の `pendingAtEnd`（0または1）。後者が次の送信より前に同じ接続で区間終了後に初めて読めた場合は `acquiredAfterEnd=1` とする。これは区間内の受信数には加算しない。
