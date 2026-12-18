# Wave 0 E　高速化後の 2D Spout2 と出力の境界

ループ 1 / 5　**[Wave 0](../../orchestration/player-stage-phase2-plan.md) の比較基準と組み込み案は合格。製品の性能判定は保留。** 実送信は約 32～33 fps。60 秒間で送った 1,969 枚はすべて観測できたが、目標 60 fps の 3,600 枠のうち 1,631 枠を描画前に飛ばした。Browser 併用時の負荷と出力の滑らかさは統合時に優先して測る。

## 設計適合と独立照合

[実験](../../../../../experiments/player-2d-spout/)の差分と追加ファイルを読み、実装担当が保存した Git 管理外の `out/` を Node.js で再集計した。レビューでは Electron、送受信機、GPU 試験、OBS、Player を起動せず、実設定、配信プロセス、UDP に触れていない。

- 成功 4 回の `build.json` は Vite 6.4.2、比較元 `4e78939d`、起点 `b6f93390`、Core は candidate。[ビルド時の記録](../../../../../experiments/runtime-core-performance/player/core-source.mjs)で `keyform-target-application.ts`、`rig-control-evaluation.ts`、`rig-control-transform.ts`、`rig-control-warp-lattice.ts`、`snapshot.ts` の 5 件すべてが preload で読み込まれ、生成物に含まれた。現行ソースの SHA-256 と candidate・selected が一致。各回の main / preload の実ファイルと専用実行ファイル 2 種も記録のハッシュに一致した。
- [隔離ビルド](../../../../../experiments/player-2d-spout/native/build-watch.ps1)で使った SDK の複製 2 件は、原本の共有メモリ名 2 種だけを置換した内容とバイト単位で一致。`probe-sync-isolated.exe` と `watch-isolated.exe` の両方に専用名 `RiggingLabPhase2SenderList`、`RiggingLabPhase2Active` があり、通常名 `SpoutSenderNames`、`ActiveSenderName` の終端付き文字列はない。送信名の乱数部は 4 回とも異なる。Electron のプロファイルも実行先ごとに分ける。隔離範囲は一覧とアクティブ選択で、GPU と Windows の名前空間は共有する。
- 動画の `config.json` と `leg-*.json` で r2242、Electron 42.4.1、WebGL2 / ANGLE、GeForce RTX 4070 SUPER / D3D11、1080 × 1920、オフスクリーン、目標 60 fps、画像 IPC 上限 2、同期送信を確認。[共通入力](../../../../../experiments/player-2d-spout/motion.mjs)で顔 X・Z、体 X、口を動かす。準備中の画像 2 枚で両端を除く変化は短期 323,738、連続 323,696、追加比較 324,059 画素。各区間でコンパイル済み評価・描画数は描画枚数と一致し、一時コンパイル・一時インスタンス生成は 0。
- `bench-nnUydV` はビルドと設定のみで区間ログがない。実装担当によると初回のサンドボックス内で Electron が起動できなかった。集計から除外した。

## 送信の有無と読み戻しの比較

各区間の冒頭 2 秒を除き、入力時刻を基準に区切った。短期は通常→送信→送信→通常、追加比較は中央に読み戻しだけの 2 区間を挟む。各 6 秒を条件別に合算した。連続は通常 8 秒の後に送信 60 秒。fps は描画枚数を設定秒数で割り、処理時間は全対象フレームの平均 ms。通常は同じオフスクリーンでの描画のみ。

| 実測先 | 条件 | 描画 / 目標枠 | fps | 姿勢 | 読み戻し・反転 | 画像 IPC 呼出 | IPC 往復 |
|---|---|---:|---:|---:|---:|---:|---:|
| `bench-u6gSSr` | 通常 | 608 / 720 | 50.67 | 14.56 | — | — | — |
| 同上 | 送信 | 388 / 720 | 32.33 | 15.14 | 5.19 | 7.46 | 38.76 |
| `soak-wdbxDa` | 通常 | 408 / 480 | 51.00 | 14.24 | — | — | — |
| 同上 | 送信 | 1,969 / 3,600 | 32.82 | 15.09 | 5.36 | 6.84 | 37.77 |
| `bench-9KSPtX` | 通常 | 664 / 720 | 55.33 | 11.91 | — | — | — |
| 同上 | 読み戻しのみ | 609 / 720 | 50.75 | 12.37 | 4.73 | — | — |
| 同上 | 送信 | 400 / 720 | 33.33 | 14.98 | 5.21 | 6.68 | 37.11 |

[高速化前](../player-3d-feasibility/w2-spout-2d-measured.md)の短期同期版は通常 21.00、送信 16.67 fps。今回は姿勢評価が短くなり、送信を加えたときの低下が大きい。追加比較では全フレームを読み戻して上下反転し、画像 IPC と送受信を省いた場合に 50.75 fps まで戻る。残りの差には IPC、パイプ、送受信プロセスの負荷や姿勢評価の変動も含まれる。IPC 往復は次の描画と重なり、各列を足して表示遅延にはできない。

## 受信と再取得

集計器を使わず両端各 8 画素の RGB から識別子、A/B、世代、入力番号を復号。送信名・寸法・DXGI 28、書込時刻と順序、送信完了数、両端の一致、初回の受信通知を照合し、`summary.json` の各区間と比較した。単独送信では描画後の IPC・パイプ待ちによる破棄、送信後の欠番、両端不一致、混入、逆順、重複は各 0。

| 条件 | 有効通知 / 送信 | 書込から通知までの最小 / 中央 / p95 / 最大 ms | 通知間隔 p95 / 最大 ms |
|---|---:|---:|---:|
| 短期 | 388 / 388 | 3.830 / 6.190 / 17.058 / 35.239 | 44.020 / 59.443 |
| 連続 | 1,969 / 1,969 | 3.796 / 6.073 / 15.544 / 60.740 | 45.068 / 94.799 |
| 追加比較 | 400 / 400 | 3.885 / 5.860 / 8.168 / 10.111 | 36.510 / 51.829 |

分位は昇順で ceil(件数 × 分位) 番目。通知間隔は同一区間内だけで計算した。時間は main のパイプ書込直前から観測プロセスの出力を main が受けるまで。描画、画像 IPC、OBS 表示を含まない。[観測側](../../../../../experiments/player-2d-spout/native/watch.cpp)は両端を別々に読むため、動画の全画素や表示の連続性を保証できない。

`bench-u6gSSr/leg-4.json` は同じ描画 200 枚を 2 名へ複製した 6 秒。A は受信 PID 12796 のまま送信 PID 47888 → 53088、接続番号 1 → 2、有効通知 70 → 86。停止中 35 枚とパイプ待ち 9 枚を除き 156 / 156 枚を観測。終了から再起動まで 1,016.656 ms、前後の通知間隔 1,463.757 ms、新世代の初回書込から通知まで 363.844 ms。別名 B は 200 / 200 枚で、32 枚は送受信とも A の停止中。両系統で混入・両端不一致・送信後の欠番は 0。独立した Player 2 台の負荷、異常終了からの復旧、無瞬断は未確認。

## 透過

`probe-wOgBUF` の静止画は乗算済み RGBA8。送受信の生データ各 8,294,400 バイトが一致し、2,073,600 画素のうち透明 1,614,381、半透明 19,740、不透明 439,479。髪先の固定領域 (216, 1030) から 138 × 100 に半透明 869 画素。RGB が α を超える画素は 0。静止画は専用の同期版を送受信両方で使った。この測定にストレート α 変換と OBS 合成は含まれない。

## 裁量判断と後続の確認

[出力の合意](../../../architecture/stage-phase2-decisions.md)と [Stage の境界](w0-a.md)に沿い、次の案を採用候補とする。以下は製品での実装・検証事項。

1. Stage ごとに Browser ON、Spout2 OFF を初期値とし、独立に保存・復元する。Browser の URL・認証を維持。送信名は Stage 固有の固定名にし、人物・モデル・形式の交換でも維持する。同名競合や SDK の改名は拒否し、明示名で受信する。製品は通常の送信元一覧を使うため、登録時のアクティブ選択への影響も確認する。
2. Spout2 ON 時だけ専用の `sandbox: true` オフスクリーン描画と GPU 書込完了を待つ同期送信ヘルパーを作る。画像 IPC は最大 2 件を出発点にし、上限時は読み戻し前、パイプ待ち時は書込前に破棄して数える。Browser 接続時の休止と最終切断約 2 秒後の復帰はプレビューだけに適用し、プレビューを閉じても送信を維持する。
3. [先行の白黒合成試験](../player-3d-feasibility/obs-spout.md)を踏まえ、ヘルパーでストレート α に変換し、Spout2 Capture の Default（3）を候補にする。変換負荷と白黒両背景での髪先・輪郭、同名再取得を実経路で再確認する。
4. OFF で対象経路の配布と待受・接続または描画窓・IPC・パイプ・ヘルパーを終了し、設定を残す。両方 OFF でも入力・演技・プレビュー・Control Channel を保つ。Control 終了時はその Stage の両出力を解放する。片方の開始失敗・異常終了・停止待ちを他方へ波及させない。
5. Browser 単独・Spout2 単独・併用・両方 OFF、再起動、モデル交換、2 Stage 同時運用で、Native・Browser 描画と実効受信 fps、描画前の飛ばし、送信前破棄、送信後欠番を分けて測る。併用時の性能低下が運用を制約する場合は統合判断に戻す。

## テスト適合・結果と再現手順

レビューで `node --test experiments/player-2d-spout/*.test.mjs` を実行し **10 / 10 合格**。隔離名と両実行ファイルの検査 2 件、読み戻し専用区間の検査 1 件、マーカー・パイプ抑制・異常集計・再起動・連続区間 5 件、透過処理 2 件。`git diff --check -- experiments/player-2d-spout` は指摘なし。Wave 0 E の要修正差分なし。

実機側の再現には [前提条件](../../../../../experiments/player-2d-spout/README.md)を満たす Windows 環境で、配信や他の GPU 計測と重ならないように以下を順に用いる。

```powershell
.\experiments\player-2d-spout\native\build-watch.ps1 -Isolated -SyncSender
.\experiments\player-2d-spout\native\build-watch.ps1 -Isolated
node experiments/player-2d-spout/run.mjs bench 60 1080 2 sync --isolated
node experiments/player-2d-spout/run.mjs soak 60 1080 2 sync 60 --isolated
node experiments/player-2d-spout/run.mjs probe --isolated
node experiments/player-2d-spout/run.mjs bench 60 1080 2 sync --isolated --compare-readback
```
