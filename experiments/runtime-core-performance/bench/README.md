# Runtime Core と Stage のオフライン計測

Node.js 24 とインストール済みの Player の Vite を使う。[共通入力](../inputs/)を用意し、リポジトリ直下で次の順に実行する。モデルごとに終了を待つ。変更前と候補版で同じ Node、同じマシン、同じ入力とコマンドを使い、他の高負荷処理を避ける。

```powershell
node --test experiments/runtime-core-performance/bench/measure.test.mjs
node experiments/runtime-core-performance/bench/run.mjs C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export/runtime-export.json experiments/runtime-core-performance/inputs/local/w0/self.json --start 2600
node experiments/runtime-core-performance/bench/run.mjs C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime-export.json experiments/runtime-core-performance/inputs/local/w0/chappy.json --start 140
```

- `--start` は準備を開始する配列位置（0始まり、既定0）。既定は `--warmup 20 --frames 80 --runs 2`。本人は2600〜2619を準備、2620〜2699を測定。チャッピーは140〜159を準備、160〜239を測定する。動作確認には `--start 0 --warmup 1 --frames 2 --runs 1` を使える。
- 通常2回、詳細2回の順に毎回新しい Node プロセスを起動する。[Stage](../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts) と同じく、標準のバリアント・物理、空のキャッシュで packageLoad の snapshot を一度評価する。指定位置から各フレームの番号、経過時間、パラメータ値をそのまま使い、リセットなしの render-frame で状態を引き継ぐ。区間前の物理状態は再現しない。ウォームアップも同じ評価経路を通す。
- 出力は毎回 Git 管理外の `bench/local/bench-*/` を新設する。標準出力の `summary.json` のパスを保存する。各回の生標本は `normal-1.json` などに、集計は `summary.json` の `runs`（各回）と `pooled`（経路別の全標本）に残る。比較時は `identity`、`config`、実行環境の一致を確認する。版は `head`、変更ファイル一覧の `changes`、実行したバンドルの `environment.workerSha256` で区別できる。

## 数値の読み方

主指標は `pooled.normal.stage.runtimeCoreEvaluationDurationMs`。姿勢評価全体は `poseEvaluationDurationMs`、Stage の描画入力作成全体は `stageDurationMs`。単位は ms。中央値は偶数なら中央2値の平均、p95 は昇順の ceil(0.95 × 件数) 番目。最大値も併記する。詳細計測を有効にした `pooled.deep.core` は処理の内訳を調べるために使う。出力作成に変形階層、その中にワープ・回転を含む。時間の合算はできず、計測の負荷もかかる。

`runs` の CPU は測定ループ全体の Node プロセスのユーザー・システム時間（µs）。`cpuPercentOfMachine` はその合計を経過時間と論理 CPU 数で割った百分率。メモリはループ前後の RSS・ヒープなど（バイト）と、起動・読み込み・準備を含む測定終了時までのプロセス最大 RSS（KiB）。GC は強制しない。短区間の CPU とメモリは測定粒度や GC の影響を受ける。

保存済みの入力を待機なしで順に評価する。ライブ入力の集約、描画、配信、OBS 接続は対象外。GPU を使う描画経路を通らず、GPU カウンターも取得しないため `gpu` は null。実機 Player の fps や GPU 負荷は別途確認が必要。
