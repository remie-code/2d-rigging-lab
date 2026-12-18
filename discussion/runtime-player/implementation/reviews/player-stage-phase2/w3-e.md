# Wave 3 E　統合した出力の切替と復元

**独立レビュー 1 回目で合格。** [Wave 3 E](../../orchestration/player-stage-phase2-plan.md) の判定対象は隔離した統合ビルド `stage-YCrgwP`。Browser Source と Spout2 の全 4 状態を再起動で復元し、競合時の他方の稼働、再試行、プレビューを閉じた後の送信と Control 終了時の解放を確認した。実効 fps、同時運転、表示品質の総合判定は Wave 4 に残る。

## 設計適合

[合意事項](../../../architecture/stage-phase2-decisions.md) と [Wave 0 E](w0-e.md)・[Wave 1 A](w1-a.md)・[Wave 2 E](w2-e.md) に照らし、次の 3 点を現行ソースでも確認した。

1. [Stage の組立](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) はスロット別の従来の Browser 資格情報と送信名 `RiggingLab-Stage-<slotName>` を使う。[出力管理](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts) は経路ごとに設定読込・有効化・保存・停止・再試行を行う。初期値は Browser のみ ON。復元待ちが入力や Control Channel の初期化を妨げない。
2. [Overview](../../../../../apps/runtime-player/src/control/overview-page.tsx) から [出力操作](../../../../../apps/runtime-player/src/control/outputs/output-panel.tsx)、Control の preload、[main の IPC](../../../../../apps/runtime-player/src/main/outputs/output-bridge-handlers.ts) へ辿った。操作は Control のメインフレームに限定する。[配布処理](../../../../../apps/runtime-player/src/main/stage/stage-output.ts) は有効な出力に現在の状態を再送する。Browser 接続中の休止と切断後約 2 秒の復帰はプレビューに適用し、[Spout2 の専用描画窓](../../../../../apps/runtime-player/src/main/outputs/spout2/spout2-output.ts) は独立する。
3. 停止時は対象の購読を解除し、Browser のサーバー、または Spout2 の IPC・描画窓・送信機を終了する。Control 終了時は配布を止め、[終了処理](../../../../../apps/runtime-player/src/main/window-management/control-window-recovery.ts) が両出力の終了と設定保存を待ってから、main がスロットを解放する。

## 保存済み実機試験の独立照合

実装担当の [統合試験](../../../../../experiments/player-2d-spout/README.md) の Git 管理外の保存先 `experiments/player-2d-spout/out/stage-YCrgwP/` を使用した。レビューでは Electron、GPU 試験、送受信機、OBS を起動せず、UDP、本人の設定・配信環境とモデル原本には触れていない。PowerShell から `node -` に検算処理を渡し、実験の集計関数を使わずに次を照合した。

- `stage.json` の SHA-256 とコピー先のビルド成果物 14 点すべてが一致。main は `f90c817497ce640419bf58baa5799e16dbbfbaa7dd3ed079b6fd27a9b2a7f8d3`、専用 CJS は `28912788f90288c789c4ef2ab9e0f95f7cb1562165dc0244e97b7dca23c81ada`。レビュー時点の `apps/runtime-player/out` は専用 CJS が一致し、main と renderer 側 8 点は内容またはファイル名が変わっていた。比較時の main（`1e2fa39f…`）の差分はモデル選択・登録と保存待ちの変更。更新後のビルドにはこの実機結果を引き継がない。`stage-37s7Dr` は試行記録がなく除外した。
- [準備](../../../../../experiments/player-2d-spout/stage-setup.mjs) と [起動](../../../../../experiments/player-2d-spout/stage-launch.mjs) で、複製したモデル、専用 appData・profile、ランダムな試験スロット、trackingHost、UDP 作成拒否、実行前の送信機・引数検査を確認した。コピー先の production 用パスにある送信機は隔離版原本と同一。送信機・probe・watch は記録のハッシュに一致し、終端付きの専用名 2 種を含み、通常の一覧・アクティブ選択名を含まない。今回の受信は probe。GPU と Windows の名前空間は共有する。
- `trial-0.json` ～ `trial-4.json` の 14 状態、Control の出力ボタン操作 9 回と `results.json` の起動時・終了時の値を照合した。Electron 42.4.1、全回同じモデル ID、r2242。初回は登録・選択、残り 4 回は起動時復元。途中の設定ファイルは毎回 [実行側](../../../../../experiments/player-2d-spout/stage-run.mjs) が検査し、レビューでは次回起動時の実状態と最終の設定ファイル 2 件を再確認した。

| 試行 | 起動時 | 終了時の設定 | 稼働・解放の証拠 |
|---|---|---|---|
| 0 | Browser のみ | 両方 ON | 同名競合で送信機だけ終了コード 1。Browser は接続 1 のまま。競合解消後に再試行し PID 26676 で受信。プレビューを閉じて構図を変更・復元 |
| 1 | 両方 ON | Spout2 のみ | Browser を止めて優先ポートを占有し、一時ポートで起動。占有解除後の再開で元の URL に復帰。復元直後・競合中・Browser 停止後も PID 35312 で受信 |
| 2 | Spout2 のみ | 両方 OFF | PID 39312 で受信。停止後は両方停止、送信を観測せず |
| 3 | 両方 OFF | Browser のみ | モデルとプレビュー窓を復元。送信機なし。Browser を再開して元の URL を確認 |
| 4 | Browser のみ | Browser のみ | 元の URL を復元。送信機なし |

隔離スロットに保存された認証情報から各ポートの URL を再構成してハッシュを照合した。通常 6 回と一時ポート 1 回の全組で認証あり 200、なし 401。非表示 Chromium の 2 起動で計 4 回、接続 1、WebGL2 利用可、描画中の診断を記録した。診断の連続性やフレーム数は未測定。5 回とも Control 終了時の子プロセス一覧が一致し、意図した競合以外は終了コード 0。各終了後の優先ポート再確保と同名受信の 400 ms タイムアウトを実行側が検査した。これは送信機終了の補強証拠で、OS 内の全資源を列挙した結果ではない。

## 受信画像

7 枚とも明示した同一送信名、1080 × 1920、DXGI 28、frame 0。各 8,294,400 バイトの SHA-256、α の区分、不透明画素の x 座標の平均を再計算した。各画像は透明 1,614,381、半透明 19,740、不透明 439,479 画素。標準姿勢 6 枚は Wave 2 の `product-3NbO4Y/first.rgba` と全バイトが一致した。

プレビュー閉鎖後も Browser 接続中に同じ送信機で x 平均が 563.195 → 623.195 → 563.195 px と変わった。基準 RAW を右に 60 px ずらし、左端を透明な黒で埋めると、移動時の画像との α 差は 0。RGB 差は不透明な 3 画素のみで、絶対差の最大値は R 2、G 2、B 3。再描画と転送を含む別画像の比較で、差の発生箇所は特定できない。

## テスト適合と再現

リポジトリ直下で `node --test experiments/player-2d-spout/*.test.mjs` は **22 / 22 件成功**。うち隔離・認証先・画素判定 4 件と Wave 4 用の計測部品 6 件を追加。追跡済み差分の `git diff --check -- experiments/player-2d-spout` も指摘なし。実機側の再現は Windows x64 で統合ビルドと[隔離版 3 種](../../../../../apps/runtime-player/native/spout2/README.md#隔離試験)を用意し、配信や他の GPU 試験と重ならない時間に `node experiments/player-2d-spout/stage-run.mjs` を実行する。

`apps/runtime-player` で次を独立実行し、**19 ファイル 144 / 144 件成功**。経路別の保存失敗・再試行、起動失敗と停止待ちの分離、Browser の認証・接続・停止、プレビュー再表示時の再配布、専用描画・終了と IPC 境界を確認した。設定書込失敗は単体試験で扱った。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/outputs/ src/main/broadcast-source/ src/control/outputs/ src/main/stage/stage-output.test.ts src/runtime-player-boundary.test.ts src/outputs/spout2/ src/runtimes/two-d/renderer/static-stage-canvas-renderer.frame-pacing.test.ts
```

## 裁量判断・残課題

Wave 3 E の修正要求なし。出力操作に実ボタン、登録・構図変更に Control API を使い、窓を非表示にした隔離試験を採用した。両方 OFF での入力・演技の実動、実 OBS 表示、通常の送信元一覧への影響、配布版の動作は今回の証拠に含まれない。

[Wave 4 用の計測部品](../../../../../experiments/player-2d-spout/metrics-README.md) は試験用の書込直前に両端へ識別子・世代・連番を入れる。パイプ書込と完了、書込時刻別の観測数、通知到着時刻別の実効受信数、欠番・重複・再接続の区別は合成データで確認した。実機の連続計測は未実施。次は対象ビルドを再固定し、2 台同時と片側終了、モデル再読込、同一観測機での同名再取得、Browser 併用と単独運転で Native・Browser 描画と実受信を分けて比較する。白黒背景の透過・画質確認は印を付けずに行う。
