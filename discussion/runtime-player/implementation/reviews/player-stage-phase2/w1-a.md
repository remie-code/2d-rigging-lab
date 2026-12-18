# Wave 1 A　Stage と既存 2D の接続

[計画](../../orchestration/player-stage-phase2-plan.md)・[合意事項](../../../architecture/stage-phase2-decisions.md)・[変更前の寿命と境界](w0-a.md)。コードの相対パスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) が起点。

**Wave 1 A は独立レビュー 2 回目で合格。** 連続交換で失効した自律動作と揺れ設定が一時的に届く問題を修正した。再現試験で旧モデルからの通知は交換時・終了時ともに 0 件。後続モデルの通知はプレビューと外部出力の両方で確認した。

実装担当の最終確認は `apps/runtime-player` で `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` と `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1`。型検査成功、172 ファイル 1,213 件成功。サンドボックスで音声モーションの保存試験 3 件が権限エラー等になり、通常の一時領域で同じ試験を再実行して解消した。`NEUTRAL_MOTION_MODEL_JSON` を指定していないため、実モデルを使う neutral-motion-library と contextual-neutral-endurance の計 2 件はスキップした。独立試験の範囲と結果は末尾に記す。

## Stage をコードから辿る

1. [main の入口](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)は役割を決めてスロットを確保し、解決済みの起動情報から [createRuntimePlayerStage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) を一度だけ呼ぶ。終了処理を先に登録し、ready 後に initialize する。役割選択だけの場合は Stage を作らない。
2. [窓とトレイ](../../../../../apps/runtime-player/src/main/stage/stage-windows.ts)、[出力](../../../../../apps/runtime-player/src/main/stage/stage-output.ts)、役割別の入力、[Channel](../../../../../apps/runtime-player/src/main/stage/stage-channel.ts)、[モデル交換](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) を組み立ててから表示する。交換時も入力元、出力先、Channel サーバーは同じ。モデル依存の書込先と履歴は解除する。
3. [読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) は要求順を記録する。ディレクトリ読込は並行できるが、モデルの着脱と前回パスの保存は直列に行う。選択取消や履歴なしでは交換しない。新しい選択や終了で失効した要求は `superseded` を返し、[Control](../../../../../apps/runtime-player/src/control/control-window-app.tsx) は古い結果を表示しない。通常の交換開始・読込失敗で使う解除処理を共通化した。
4. 表示変換の非同期計算は、リセット前の要求や、後続の計算が先に適用された要求を破棄する。Browser 接続時の休止はプレビューのライブ表示にだけ適用する。窓を開き直すと現在の窓へ最新値を送り直す。
5. Control を閉じると before-quit で初期化、モデル交換、配送を失効させ、入力停止・プロファイルと窓の設定保存・開始済みの前回フォルダ保存を待つ。will-quit で残る資源に停止を要求し、ロックを解放する。従来どおり、保存処理の内部で吸収された失敗は成功と区別できず、サーバー停止の完了までは待たない。

## Wave 2 の受け渡し

A が起動、Stage の組立、モデル交換、共通 IPC・preload、Control の合成、ビルド設定を持つ。各担当は専用部品とテストを作り、Wave 3 で A が接続する。専用 IPC の型やチャンネルは担当別の新規ファイルに置き、共通の窓に公開する API は A が統合する。

### B　[登録、選択、構図](w0-b.md)

- `main/characters/`、`main/stage/selection/`、`main/stage/framing/`、`control/selection/` を担当。解決済み launch の `defaultUserDataPath` は登録簿、`slotUserDataPath` と `slotName` は Stage 固有の設定に使う。共有更新は独自に排他する。
- 旧データは `RuntimePlayerStartupStateStore.getSnapshot()` の状態と最終パス、`RuntimePlayerWindowStateStore.getSnapshot()` の状態と基準構図を使う。既存の初回コピーの失敗と履歴なしを区別する。ファイルの読込・検証は既存の `loadRuntimeExportDirectory` を再利用し、実フォルダと `payload.summary.packageId` で登録と照合する。
- A は選択したパスを `createStageModel` が返す `select(resolveDirectory, operation, remember?)` で手動・復元と同じ処理へ渡す。B は接続前に照合できるモデル ID、パス、期待する packageId と基準の `RuntimePlayerStageViewTransform` を返し、旧 ID の保留保存、成功した選択の記録、ID ごとの構図更新と終了時の保存待ちを提供する。A は `windowState.updateStageViewTransform` で復元し、基準構図の変更だけを B に渡す。移行できない場合は旧データを保護して再試行できるようにする。

### C　[本人と自律](w0-c.md)

- `main/role-composition/input-subsystem.ts` の `composeRuntimePlayerInputSubsystem(role, deps)` と戻り値 `RuntimePlayerInputSubsystem` を接続点にする。内部の入力・校正、自律・Channel、2D 変換とそのテストを担当。入力と自律の処理は `main/controllers/`、モデル固有の変換は `main/models/two-d/mapping/` に整理する。A が利用する公開関数を移す場合は import 変更を A に引き継ぐ。
- A がモデルの着脱、Channel の書込先、Stage Motion と表示先への配布を接続する。C は `model-mapping-bridge-handlers.ts` のプロファイル取得中に交換・切断したとき、古い処理から新しい値を消去・上書きしないことを検証する。頭の位置・回転、校正結果と一時正面、演技由来の駆動値を保つ。新しい機器の追加は本人入力の側に閉じる。

### D　[2D の評価・描画](w0-d.md)

- `stage/runtime-evaluation/` と `stage/stage-renderer/` の評価・描画を `runtimes/two-d/` に分ける。E も利用する描画入口は `runtimes/two-d/renderer/static-stage-canvas-renderer.ts` の `createStaticStageCanvasRenderer(canvas, options)`。既存の `StaticStageCanvasRenderer` のモデル、差分、揺れ、ライブ値、構図、クリア、破棄を維持する。
- 移動に伴い `stage/stage-window-app.tsx`、`stage/browser-source/browser-source-stage-renderer.ts`、`main/dynamics-tuning-profiles/dynamics-tuning-profile-store.test.ts` の import、`main/broadcast-source/browser-source-stage-client-assets.ts` の開発用配信パスとそのテストは D が調整する。配信可能範囲は必要な描画用ディレクトリだけに絞る。
- リポジトリ直下の `experiments/runtime-core-performance/` と `experiments/player-2d-spout/{bench-preload,preload,profile-input}.mjs` の移動先 import も D が追従する。E の新しい描画先と移動が重なる場合は描画器を渡して個別にテストする。

### E　[プレビューと外部出力](w0-e.md)

- `main/outputs/`、上記 D の担当を除く `main/broadcast-source/`、`outputs/` の描画、専用 preload、送信ヘルパーと専用操作部品を担当する。画素は専用表示先と送信処理の内部に閉じる。A が画面、エントリ、同梱物を統合する。
- E はスロットごとの保存・復元、独立した開始・停止・状態通知を提供する。Browser は従来の設定・URL・認証と `RuntimePlayerBrowserSourceStatusProvider` を維持し、停止時に配布と待受を解除する。Spout2 は有効時だけ専用資源を所有する。片側の障害を他出力やモデル交換に伝播させない。
- `main/stage/stage-output.ts` の `StageOutputSink` は既存 Browser のモデル読込・解除、差分、揺れ、ライブ値・解除、表示状態の 7 操作を受ける。`connectOutput(sink)` でモデル一式または空状態、構図、保持中のライブ値を同期で再送し、継続配布の購読解除関数を返す。非同期処理と失敗の通知、資源の終了は E が持つ。Wave 1 では Browser が常時接続される。Wave 3 で A が Browser も有効時だけ購読する形に接続する。

## 独立レビュー（ループ 1）

**判定は要修正。** 自律役でモデル交換が重なると、失効したモデルのライブ値と揺れ設定がプレビューと外部出力の両方に届いた。

- **再現**　`apps/runtime-player` で PowerShell から `node -` にメモリ内の試験を渡した。実際の `createStageModel`、`createStageOutput`、`composeStaticInputSubsystem`、`registerDynamicsTuningBridgeHandlers` を組み、窓と Browser の送信先を記録用に代替した。合成モデル `old` の揺れプロファイル読込を保留し、`fresh` の選択を受理して 55 ms 後に保留を解除した。`old` は `superseded`、`fresh` は `loaded`。モデル本体の公開は `fresh` だけだったが、その前に両送信先で `old` のライブ値各 2 件と揺れ設定各 1 件を観測した。
- **原因と修正条件**　[モデル接続](../../../../../apps/runtime-player/src/main/stage/stage-model.ts#L89)が先に自律動作を開始し、[配布処理](../../../../../apps/runtime-player/src/main/stage/stage-output.ts#L185)はモデル未確定でもフレームを送る。[揺れ設定](../../../../../apps/runtime-player/src/main/dynamics-tuning-bridge-handlers.ts#L87)も、呼出元が要求の失効を判定する前に窓と外部出力へ通知する。接続が確定するまでそのモデルの値を配布せず、失効後の非同期完了でも古い値を公開しないこと。実際の自律動作と揺れ設定を通し、後続モデルの配布も確認する回帰試験が必要。[現行の遅延試験](../../../../../apps/runtime-player/src/main/stage/stage-model.test.ts)はこれらの接続処理を代替しており、処理中の配布を検出できない。
- **その他の設計・試験適合**　計画、合意事項、Wave 0 A〜E の担当境界を照合した。スロット排他、役割ごとの起動と入力・Channel の分離、早期終了・起動失敗時の解放、前回復元と手動交換、Channel の両書込先解除、終了時の保存待ちが追える。Browser 接続時のプレビュー休止、再接続と最終切断から 2 秒後の再送、窓の再表示、遅延した Stage Motion の破棄は試験で確認した。Control の 3 経路で `superseded` を扱い、API 境界の検査が新しい描画用配置も対象とすることを確認した。
- **独立再実行**　`apps/runtime-player` で `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` 成功。`node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 src/main/runtime-player-main.test.ts src/main/stage/ src/main/runtime-export-loader/ src/main/profile-slots/ src/main/startup-state/ src/main/window-management/` は 18 ファイル 119 件成功。同じ実行設定で `src/runtime-player-boundary.test.ts` の 7 件も成功した。
- **裁量・未確認点**　この判定は合成モデルと一時スロットでの独立試験とコード照合に基づく。実装担当の全体試験は再実行していない。実際の配信映像への影響、実モデル、GPU、本人の設定・運用環境は未確認。入力プロファイル取得中の旧観測については [Wave 2 C の担当](w0-c.md)に残す。

## 独立レビュー（ループ 2）

**判定は Wave 1 A 合格。** ループ 1 で観測した失効後の配布は解消した。今回の差分に追加の修正要求はない。

- **設計適合**　[モデル接続](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)は揺れと生理動作のプロファイルを先に読み、要求が有効な間だけ入力を接続する。入力接続後も有効性を確認し、設定の適用から公開までを同期で行う。[フレーム照合](../../../../../apps/runtime-player/src/shared/stage-live-parameter-frame-match.ts)は既存の ID・リビジョン・読込時刻の比較を維持し、main と描画側の双方で使う。開発用 Browser の配信許可と import 書換えは既に `/shared/` に対応している。
- **再現と回帰試験**　ループ 1 の `node -` 試験に実際の生理動作の処理も組み込み、同じ 55 ms の保留を再現した。保留中の旧モデルの値は 0 件。`old` は `superseded`、`fresh` は `loaded` となり、プレビュー IPC と外部出力の双方で `fresh` の揺れ設定各 1 件とライブ値各 3 件を観測した。保留中にモデルと出力を破棄した場合も、旧設定とライブ値の通知は 0 件だった。[main の追加試験](../../../../../apps/runtime-player/src/main/runtime-player-main.test.ts)は自律役の実際の入力と設定処理を通し、保留中の Stage Motion と新モデル確定後の通知も検査する。[出力の試験](../../../../../apps/runtime-player/src/main/stage/stage-output.test.ts)ではモデル未接続時と同一モデル再読込後の古いフレームを区別した。
- **独立再実行**　`apps/runtime-player` で `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` 成功。`node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 src/main/runtime-player-main.test.ts src/main/stage/ src/main/dynamics-tuning-bridge-handlers.test.ts src/main/physiology-bridge-handlers.test.ts src/main/runtime-export-loader/ src/main/broadcast-source/browser-source-stage-client-assets.test.ts src/stage/stage-renderer/ src/runtime-player-boundary.test.ts` は 19 ファイル 123 件すべて成功。
- **裁量・未確認点**　全体試験は実装担当が実行するため、独立試験は変更経路と関連する描画・配信・境界に絞った。合成モデルでの送信先までを確認した。実際の描画映像、GPU、実モデル、本人の設定と配信環境は検証していない。
