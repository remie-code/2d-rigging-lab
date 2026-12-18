# Stage の Spout2 受信を隔離環境で数える

Wave 4 用の試験部品。製品の main、preload、ヘルパーに変更は加えない。
[専用ランチャー](stage-launch.mjs)で起動した送信プロセスのパイプだけを計測する。
別プロセスの [watch](native/watch.cpp) が同名の共有テクスチャの両端を読み取る。
独立した通知を数えるため、同じポーズが続いても書込ごとに異なる印を付ける。
**透過や画質を比較する試験ではこの部品を使わない。**

## CPU だけでの確認

リポジトリ直下で次を実行する。Electron の起動引数と環境を組み立て、合成した画素・パイプ・観測通知を照合する。Electron、GPU、実行ファイル、OBS は起動しない。

```powershell
node --test experiments/player-2d-spout/metrics-frames.test.mjs
```

## 実機試験への組み込み

GPU の計測枠を確保したときに限り、[準備処理](stage-setup.mjs) の `prepareStage()` で計測ごとに新しいディレクトリを用意する。返った設定を `electronLaunch(config, entry)` に渡し、専用の Electron main を起動する。長い試験では、起動・準備・終了の余裕を含めて外側の `options.timeout` と観測側の `timeoutMs` を延ばす。既定では外側が 100 秒、観測側が 220 秒。2 台を比べる場合は台ごとに別の準備先、UUID、観測プロセスを使う。

次は試験専用 main の中での呼び出し順。モデル選択・出力切替・入力は試験シナリオ側に置く。送信開始から計測開始までの準備時間と、測定区間、停止中の時間を記録しておく。

```js
import { readFileSync } from "node:fs";
import { launchStage } from "./stage-launch.mjs";
import { startSpoutMetrics } from "./metrics-main.mjs";

const config = JSON.parse(readFileSync("stage.json", "utf8"));
const metrics = await startSpoutMetrics(config);
let stage;
try {
  stage = await launchStage(config, metrics);
  await prepareScenario(stage);
  metrics.begin("spout-alone");
  try {
    await runScenario(stage);
  } finally {
    metrics.end();
  }
  // 必要に応じて別の名前で begin / end を繰り返す。
} finally {
  try { await metrics.finish(); }
  finally { stage?.control.close(); }
}
```

- `startSpoutMetrics` は製品の import より前に呼ぶ。起動先は `out/stage-XXXXXX`、送信名は `RiggingLab-Stage-test-<UUID v4>`。専用のプロファイル、アプリデータ、起動引数を照合する。製品のコピー内に配置した送信機、隔離版原本、`native/out/watch-isolated.exe` について、専用の登録表とアクティブ選択の両方があり、通常名が混在しないことと SHA-256 を検査する。送信機を作る際も、ランチャーと計測側で絶対パス、ハッシュ、送信名、寸法を照合する。
- `launchStage` は実設定への接続を避けるため専用のパスを使い、UDP を無効にする。通常版の送信機、実配信中の名前、OBS や本人のプロファイルを使わない。GPU と Windows の名前空間は他のアプリとも共有する。
- 同名の OFF → ON を調べるときは観測機を終了せず、切替をまたいで計測する。定常区間の比較では切替前後を別区間にする。Control を閉じる前に `finish()` を待つ。最後の書込に対する遅れた通知用に 200 ms 待ってから観測を止める。結果は試験ディレクトリの `metrics-raw.json` と `metrics-summary.json` に一度だけ書く。観測機の早期終了などで `errors` があるログは集計から除く。

## 数値を読む

入力は 1080 × 1920、下の行が先頭の乗算済み RGBA8。書込直前に最終行の左 8 画素と先頭行の右 8 画素に同一の印を入れる。RGB 24 バイトの内訳はプロセスごとの乱数 16 バイト、送信世代と連番が各 4 バイトのリトルエンディアン。α は 255 なので、送信機の上下反転とストレート α 変換後に左上・右下の値を直接比較できる。

| 項目 | 意味 |
| --- | --- |
| `periods` / `total` | `begin` 以上 `end` 未満の区間別集計と、起動準備・終了待ちも含む全体。定常 fps は区間別に読む。 |
| `writes` / `writeFps` | 区間内に main が画像の書込を開始した回数と毎秒換算。入力数、描画数、GPU の完了数は別途確認する。 |
| `pipeCompleted` / `failed` / `pending` | 上記のうちパイプ書込完了数と、失敗・未完了の連番。生ログの `backpressure` は write が false を返した記録で、廃棄を意味しない。 |
| `observed` / `missing` | 区間内に書き始めた画像のうち両端の一致を確認した数と、確認できなかった連番。区間後の初回通知も対応付ける。未観測には観測間隔内の上書き、書込失敗、観測終了も含み得る。 |
| `arrivals` / `arrivalFps` | 区間内に main が受けた有効な初回通知数と毎秒換算。前区間から遅れて届いた分も含む。 |
| `writeToNoticeMs` | 書込直前から main で観測機の行を受け取るまで。同じ main の単調時計を使う。描画・画像 IPC・OBS 表示は含まない。 |
| `noticeIntervalMs` / `watchIntervalMs` | 有効な初回通知の間隔。順に main での受信時刻、観測機内の読取後の時刻を使う。分位は昇順の ceil(n × 分位) 番目。 |
| `senders` / `connections` / `reconnections` | ヘルパーの世代と PID、初回書込から最初の有効通知までの時間、有効通知に現れた接続番号と再接続回数。 |
| `faults` | 送信名・寸法・DXGI 28 の不一致、ゼロ、両端不一致、未登録の印、重複、逆順、観測番号などの異常。逆順は対応する連番を一度だけ数える。 |

観測機は約 3 ms 待って次の読取に進み、前と同じ両端は再通知しない。両端以外の画像の完全性や、OBS 表示の連続性はこの値から判定できない。実際の性能には試験のマーカー書込、ログ記録、観測処理の負荷も含まれる。
