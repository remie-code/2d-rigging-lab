# Wave 3 用の Stage 単体計測

現行の Export ローダーと WebGL2 を使い、非表示の Electron 窓で Native Stage と Browser Source の描画アダプターを別々に計る。本人は self-r2242、チャッピーは chappy-r844。両方を指定すると各モデルに窓を一つ割り当て、準備完了を待ち合わせて同じ時刻に測る。通常の Player や OBS の起動、配信設定の読み書き、ポートの開放は行わない。

## 手順

Node 24、Player のインストール済み Vite と Electron を使用。PowerShell でリポジトリ直下から実行する。純粋 Node テストには実データも Electron も不要。

```powershell
$player = 'experiments/runtime-core-performance/player'
node --test "$player/replay.test.mjs" "$player/core-source.test.mjs"
```

実測は [Wave 0 の共通入力](../inputs/README.md) の `inputs/local/w0/{self,chappy}.json` とローカル Export が揃った環境で行う。Export の基点は `RIGGING_ROOT`、既定は `C:/workspace/remie/rigging`。現行ローダーの版番号と、元の manifest・model、入力列、設定のハッシュを [Wave 0 の識別子](../../../discussion/runtime-player/implementation/reviews/runtime-core-performance/w0-inputs.md) と照合する。再生成や既存データの上書きは行わない。

下記は Wave 3 の実行例。各行で検証用バンドルを作り、専用の Electron プロセスを起動する。高負荷の作業や配信を避け、1 行ずつ終了を待つ。

```powershell
node "$player/run.mjs" native self
node "$player/run.mjs" browser self
node "$player/run.mjs" native chappy
node "$player/run.mjs" browser chappy
node "$player/run.mjs" native both
node "$player/run.mjs" browser both
node "$player/run.mjs" browser both 60
```

## Core の旧版との比較

既定は作業ツリーの現行版。`--baseline` を付けると、同じ Player と計測器で Core だけを `4e78939dab6509ab11e4104246ab7171b1980848` に切り替える。ローカルにこの Git オブジェクトが必要。比較する 2 回は同じ作業ツリー、入力、引数を使い、途中でソースを変更しない。

```powershell
node "$player/run.mjs" native self --baseline
node "$player/run.mjs" native self
```

[読込フック](core-source.mjs)は基点との `git diff` と未追跡ファイルを毎回調べる。Core の変更済み TypeScript を、旧版では `git show` で取得した内容、現行版では作業ツリーから読んだ内容で Vite に渡す。ディスク上のソースは書き換えない。テスト以外の追加・削除・改名、対象外の変更、変更モジュールのフック迂回、ビルド前後の差分一覧や変更ソースの不一致を検出すると起動前に中止する。

`plan.json` の `core`（集計では `summary.json` の `plan.core`）に `mode`、基点、HEAD、除外した `.test.ts` の一覧と、変更ファイルごとの現行・選択ソースの SHA-256 を記録する。`loadedBy` はフックがソースを渡したバンドル名、`renderedBy` は出力にコードが残ったバンドル名。空配列はそれぞれ未読込、出力への寄与なしを示す。比較時は両版の `candidateSha256` が一致し、対象ファイルの `selectedSha256` と `preload` への反映、最終的な `bundleHashes` が想定どおりか確認する。

## 条件と読み方

- Native は 1127×920、Browser Source は 800×600、DPR 1。各窓は offscreen、60 Hz 指定。既定のバリアントと物理で初期化し、準備 2 秒、計測 10 秒（末尾に `60` を指定すると 60 秒）。本人は収録開始 40 秒から準備し、42 秒から計測。95 秒で先頭に戻る。チャッピーは合成動作の 8 秒から準備し、10 秒で先頭に戻って計測する。繰り返し時も物理状態を保ち、時刻は進め続ける。収録開始からの物理履歴は復元しない。
- 各入力の `deltaTimeMs` を累積し、実時間で到達した最新値を 60 Hz の各区間で最大 1 回だけ渡す。同じ入力の再送や遅れた分の一括再生は行わない。Stage の rAF で評価・描画した後に次の値を選ぶ。ライブ受信や通信待ち、Stage 自体に複数入力が滞留した場合の集約は模擬しない。
- 実行ごとに Git 除外の `local/stage-*/` を新設し、専用の `profile/`、バンドル、計画、各窓の生標本、`summary.json` を保存する。`startMs` は計測開始の Unix 時刻（ms）。生標本の `offeredMs` と `completedMs` はそこからの相対時刻。準備中の投入も含め、完了を観測した時刻が 0 以上かつ計測終了未満の件数を秒数で割った値が各窓の `measurement.fps`。
- `measurement.stage` は各時間の中央値・p95・最大（ms）。`stageDurationMs` は予定描画全体、`evaluateDurationMs` は描画入力作成、`poseDurationMs` はその中の姿勢評価、`drawDurationMs` は描画呼び出し。時間は重なるため合算しない。GPU の描画完了時刻や実画面の表示 fps は含まない。
- `memory` は準備前から全窓の計測終了まで約 1 秒おきの Electron プロセス別メモリ（Windows の `workingSetSize` は KiB）。`results` の pid で窓を照合する。入力の保持、計測用の配列や GC の影響も含む。計測後に全窓の終了を待ち合わせ、ライブ入力のクリア・再開と同一 Export の再読込後に、キャッシュを使った再描画を確認する。
- Browser Source では描画アダプターにロード済みデータを直接渡す。OBS、CEF、ネットワーク転送、校正 UI、実映像の見た目は別途確認する。実機の Player 診断値との直接比較には使えない。
