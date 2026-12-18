# Wave 3 A　人物・構図・出力を Stage と操作画面に接続

[計画](../../orchestration/player-stage-phase2-plan.md)・[合意事項](../../../architecture/stage-phase2-decisions.md)・[Stage の入口](w1-a.md)・[登録と構図](w2-b.md)・[出力](w2-e.md)。ソースの相対パスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) から。

**Wave 3 A は独立レビュー第 2 回で合格。** 設定修復後の構図と窓の復元、入力状態を取得できないときの共通操作を修正した。最終ビルドの全体試験は 1,418 件成功、実モデル依存 2 件スキップ。隔離した Electron の両役割で 120 枚を確認した。展開と最終版での Spout2 受信確認は Wave 4 で判断する。

## 操作と実装の対応

| 操作 | 接続と状態の寿命 |
|---|---|
| Player を起動 | [Stage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) が窓を作る前にスロットの移行処理を実行。共有登録は切替前の userData、選択・構図・出力はスロットの userData を使う。旧設定が読めないときは窓の文書の上書きを保留する |
| 人物・姿を登録、選択 | 両役割の [Overview](../../../../../apps/runtime-player/src/control/overview-page.tsx) に登録と選択を並べた。Control 専用の `window.runtimePlayer.characters` と `outputs` を [既存 preload](../../../../../apps/runtime-player/src/preload/runtime-player-bridge.ts) から公開。登録しても現在の表示は維持され、Show on Stage で切り替わる |
| 従来の Open、前回復元、登録から選択 | [Stage 側の選択処理](../../../../../apps/runtime-player/src/main/stage/stage-character.ts) が要求ごとに読込先を決め、[共通の読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) と [モデル接続](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) を通す。手動 Open は検証後に登録。登録不能でも表示を保ち、再試行できる。未登録のまま終了するとその姿の構図は保存されない |
| 構図を変える | 表示中の姿に基準構図を保存。交換時は新しい基準値をプレビューにも通知し、[配布処理](../../../../../apps/runtime-player/src/main/stage/stage-output.ts) で各出力に反映する。Stage Motion による一時変換は構図に保存しない |
| 出力を切り替える | Overview の Outputs と Stage の Browser 詳細を接続。停止中は URL のコピーを無効にして Overview に戻れる。出力管理が有効な経路だけを購読し、再開時にモデル、構図、最新値などを配布する |
| 終了 | [終了処理](../../../../../apps/runtime-player/src/main/window-management/control-window-recovery.ts) は入力停止、プロファイル・選択・窓設定の保存、出力の終了を待つ。移行途中の終了でもスロット解放を先行させない |

## ビルドと検証条件

[ビルド設定](../../../../../apps/runtime-player/electron.vite.config.ts)で描画器と Core を Spout2 専用の単独 CJS に取り込む。外部依存は Electron のみ。[配布設定](../../../../../apps/runtime-player/package.json)と[同梱前の確認処理](../../../../../apps/runtime-player/scripts/check-spout2-resources.mjs)は本番送信ヘルパーとライセンスを asar 外の `resources/spout2/` に置く。通常版と隔離版の混入を確認した。開発ビルドは `apps/runtime-player/out/` に作り、既存の展開版・インストーラーは更新しない。

リポジトリ直下からの手順。最後の [画面検査](../../../../../experiments/player-stage-phase2/control/check.mjs) は開発ビルドをコピーし、専用 userData とランダムなスロット、自動選択のポート、合成 Export で実行する。Electron の窓を非表示にし、フォルダ選択を代替する。実設定・実モデル、UDP、実配信環境を使わず、Spout2 の送信は開始しない。

```powershell
Push-Location apps/runtime-player
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node node_modules/electron-vite/bin/electron-vite.js build
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 --reporter=dot
Pop-Location
node experiments/player-stage-phase2/control/check.mjs --run
node experiments/player-stage-phase2/control/check.mjs --run --fail-input-check
```

## 独立レビュー第 1 回

**要修正。** Stage の接続と画面・ビルドを別々に照合した。

- 旧 startup、旧 window、移行後の stage-selection のいずれかが読めない場合、同じ姿を手動で開き、構図に触れずファイルを修復して再試行すると、倍率 1.8・位置 (12, −9) が初期値 1・(0, 0) で上書きされた。3 条件とも再起動後も失われた。別の試験では X → Y → X の正常交換でプレビュー、Browser、Spout2 の代替先へ同じ倍率 2.3・位置 (−11, 25) が届いた。B の結合試験でも、旧窓設定を修復した際に窓位置・最前面・Stage Motion を保てるかを確認対象とした。
- 初回の画面検証で自律側が本人入力用の未登録 IPC を 4 件呼んでいた。役割に応じた入力の取得に変更して解消したが、初回の `physiology.getStatus()` が失敗し後続通知もないと共通操作まで待機し続けるため修正が必要になった。
- Stage の独立試験は `apps/runtime-player` で `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/runtime-player-main.test.ts src/main/stage/stage-model.test.ts src/main/stage/stage-output.test.ts src/main/stage/selection/stage-character.integration.test.ts src/main/runtime-export-loader/runtime-export-bridge-handlers.test.ts src/main/window-management/control-window-recovery.test.ts src/main/window-state/window-state-controller.test.ts src/main/outputs/output-manager.test.ts` が 8 ファイル 88 件成功。上記の破損 3 条件と構図の正常交換は `node --input-type=module -` で Vitest に追加したメモリ上の試験。
- 画面・ビルドの独立試験は同じ場所で `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 --no-cache src/control/ src/preload/ src/runtime-player-boundary.test.ts src/main/outputs/spout2/spout2-paths.test.ts` が 30 ファイル 119 件成功。`node --check out/preload/spout2-preload.cjs`、beforePack の実行、専用 CJS の外部依存と実行ファイルの登録名の区別も確認した。
- 初回候補の全体試験はサンドボックス内で保存、リンク、通信に関する 7 件が失敗し、通常の一時領域で 188 ファイル 1,376 件成功。実モデル依存 2 件をスキップ。Git 管理外の `experiments/player-stage-phase2/control/local/check-Kfa49t/` に両役割の 56 枚と report.json を保存した。独立レビューで全件の数値と主要 10 枚を照合した。本文の横溢れ、検査対象の文字切れ、未捕捉エラーは 0 件。

## 独立レビュー第 2 回

### Stage と設定の復旧

**合格。** 初回の破損 3 条件とも、修復して再試行した直後と再起動後に倍率 1.8、位置 (12, −9) が戻った。B が保存時の仮の初期値と本人のリセットを区別し、A がモデル ID、実パス、packageId と同じ読込が続いていることを確認して復旧した構図を適用する。再試行後の入力や交換で別の表示に変わっていれば古い値を反映しない。

窓設定の復旧中に終了した場合も、読み直した文書と変更を保存する。利用中の窓は突然移動させず、復旧した位置は再表示または次回起動で反映する。最前面と Stage Motion は復旧時に反映し、手動変更は窓ごと、設定項目ごとに優先する。旧コピー不完全を組み合わせた追加 4 条件で、再試行直後の終了と通常終了は X の倍率 1.8、明示リセットは 1、Y から再選択した場合は Y が 2.4、X が 1.8。いずれも旧 Control の位置、変更したプレビューの位置、最前面と反応値 18 が残った。

独立試験は第 1 回の Stage 用コマンドに `src/main/stage/selection/stage-selection.test.ts src/main/window-state/window-state-store.test.ts src/main/window-management/browser-window-options.test.ts` を加え、11 ファイル 157 件成功。メモリ内の追加試験 7 件も成功した。

### 最終ビルド

型検査と開発ビルドが成功。全体試験は通常の一時領域で 188 ファイル 1,418 件成功、失敗 0 件。`NEUTRAL_MOTION_MODEL_JSON` を指定していないため、実モデルを使う contextual-neutral-endurance と neutral-motion-library の計 2 件はスキップした。Git 管理外の `experiments/player-stage-phase2/control/local/wave3-a-final-build.json` に全 14 ファイルの SHA-256 を記録し、全体試験後にも一致を確認した。

| `apps/runtime-player/out/` 以下 | SHA-256 |
|---|---|
| `main/main.js` | `58bb5f9e14c3224576d06deebcb276b61bdaf4684550806300a81cfbc9336d53` |
| `renderer/assets/control-CX3i0XVD.js` | `92a813591c277b28e9bc3b332befd8b7762674710cd63495bed6ef5d6c5b8b7d` |
| `preload/spout2-preload.cjs` | `28912788f90288c789c4ef2ab9e0f95f7cb1562165dc0244e97b7dca23c81ada` |

### 操作画面・配布設定

**合格。** 初回の入力状態の取得に失敗しても、人物・出力・モデル・Stage の共通操作を保つ。入力専用操作は状態が確定するまで待つ。再取得ボタンと後続の通知の両方で復帰し、新しい通知より古い応答や破棄後の応答は無視する。

| 最終ビルドの画面記録 | 本人用 | 自律用 | 確認結果 |
|---|---:|---:|---|
| `check-nuVGxm/report.json` | 26 枚 | 30 枚 | 無効な Export からの登録再試行、登録と表示の区別、役割別の操作、Browser 停止中の URL コピー無効化、再開後の同一 URL を確認 |
| `check-XI9K5M/report.json` | 30 枚 | 34 枚 | 両役割で初回の入力状態取得を拒否。失敗中も人物欄の入力、Browser の停止・再開、Stage への移動が可能。Retry Input Check で取得回数が 1 回から 2 回になり、警告が消え役割別の操作が復帰 |

記録は `experiments/player-stage-phase2/control/local/` 以下に置き、各フォルダに実画面 PNG を保存した。独立レビューでは第 1 回と同じ UI 用のコマンドで 30 ファイル 125 件が成功し、メモリ内で後着通知と破棄後の動作を再確認した。ビルド全 14 ファイルの SHA-256 が両画面試験の複製と一致した。標準 1040×760 と最小 820×620 の両幅で主要 11 枚を目視し、全 120 枚の PNG 寸法・終端と画面記録を照合した。本文の横溢れ、検査対象の文字切れ、未捕捉エラーはいずれも 0 件。最小幅ではナビだけが横スクロールし、本文は縦に最後までスクロールできる。

検証は専用の合成データと開発ビルドで行った。通常の展開版の起動、実モデル・本人の設定、クリップボードへの書込、配布物の生成、実際の OBS 映像、GPU 性能は A の確認範囲外。
