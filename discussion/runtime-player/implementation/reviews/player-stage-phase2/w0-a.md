# Wave 0 A　Stage の寿命と接続

[実施計画](../../orchestration/player-stage-phase2-plan.md)・[合意事項](../../../architecture/stage-phase2-decisions.md)・[比較図](../../../architecture/player-comparison/index.html)。現行は Phase 1.5 終了時の `b6f93390`。以下のコードパスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) からの相対。Wave 0 の製品挙動は変えない。

## 現行の境界

| 操作 | 起点と順序 | 保持・解除 |
|---|---|---|
| 起動 | `main/main.ts` → [runtime-player-main.ts](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) → `profile-slots/role-launch-resolution.ts`。役割なしなら選択と再起動。解決後は同名スロットを排他し、ready 前に userData を切り替える | 役割とスロットはプロセスの寿命。旧直下からの初回コピーは tracking-default のみ。ウィンドウ、Browser Source、入力、IPC を組み立ててから画面を読み込む |
| 復元・手動選択 | `control/control-window-app.tsx` が初回の状態取得後に一度復元を要求。`main/runtime-export-loader/runtime-export-bridge-handlers.ts` で手動、起動、再試行を同じ [読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) に渡す | 未設定とダイアログ取消では交換しない。手動読込成功後のみ前回フォルダを保存。保存失敗でも読込成功は維持 |
| 交換 | 旧プロファイルの保存を待ち、入力のモデル対応、身体追従・母音の履歴、調整値、Variants、ライブ値、Channel 書込先、Browser のモデル、表示名を解除。セッションを loading にして読込。成功時は新しいモデルを各系統に接続し、状態とプレビュー用データを通知 | 役割・入力元・校正・出力接続・Channel サーバーは保持。自律の周期処理は停止して新しい姿で再開。読込や接続の失敗では再度解除して error。旧モデルを表示し続ける保証はない |
| プレビュー | Browser 接続中はローカルのライブ値と表示変換を休止。最終切断から既定 2 秒後に再送。プレビュー単独を閉じても Control と入力・配信は残る | 再表示は `main/stage-view-bridge-handlers.ts` と `window-management/runtime-player-windows.ts` が担当。表示名と差分を再通知し、休止中を除いて最新フレームと表示変換を再送 |
| 終了 | Control を閉じるかトレイから終了を要求。[QuitController](../../../../../apps/runtime-player/src/main/window-management/control-window-recovery.ts) が before-quit で入力停止、プロファイル保存、窓設定保存をまとめて待つ。will-quit でトレイと購読を破棄し、Browser と Channel に停止を要求してロックを解放 | 三系統の完了待ちは allSettled。プロファイル内は順次実行。いずれの保存成功も保証しない。現行はサーバーの停止完了を待たない |

## Wave 1 の配置案と Wave 2 への受け渡し

Stage はスロットを確保した一つの Player の実行単位。プレビュー窓の再作成では Stage を作り直さない。下表の新しい配置はこれから実装する案。既存の処理と型を再利用し、呼出先を一つずつ追える分け方にする。

| 担当 | 現行 → 配置案 | 接続するもの |
|---|---|---|
| A 起動・終了 | `main/runtime-player-main.ts` の起動判定・排他を残し、ready 後の組立を `main/stage/` へ | 解決済み launch の role、slotName、defaultUserDataPath、slotUserDataPath、preferredPort を渡す。Stage から終了要求・終了中の判定・破棄を辿れるようにし、起動途中の失敗でもスロットを解放する |
| A 交換 | main の changing / loaded / cleared → `main/stage/` のモデル交換処理 | 共通の旧状態解除と新モデル接続を [既存コールバック](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) で呼ぶ。手動、復元、再試行、後の人物選択に同じ入口を使う。2D の Export 検証は既存 loader に閉じる |
| B 選択・構図 | `main/startup-state/` と `main/window-state/` の旧データ → `main/characters/`、`main/stage/selection/`、`main/stage/framing/`、`control/selection/` | 共有登録は変更前の userData、選択とモデル別構図はスロット。旧モデル ID を捕捉して保留保存を終え、次のモデルの基準 transform を windowState に反映。Stage Motion による一時変換は保存しない。既存の初回コピー失敗と Phase 2 の移行済み印を分ける |
| C 入力・演技 | `main/role-composition/input-subsystem.ts` の組立を維持し、本人と自律の処理を `main/controllers/`、2D 変換を `main/models/two-d/mapping/` へ整理 | A は入力の組立を一度だけ選び、モデルの着脱、Channel 書込先、ライブ値、構図の駆動を接続。C は頭の位置・回転と校正情報を保ち、入力切断、古い非同期処理、自律の停止を扱う。Channel は自律専用で起動時 Closed |
| D 評価・描画 | `stage/runtime-evaluation/`、`stage/stage-renderer/` → `runtimes/two-d/` | 既存の 2D データと描画 API を共有。プレビュー、Browser、Spout2 の各描画先で評価。D は計測用 import を追従し、A は `runtime-player-boundary.test.ts` の renderer・生入力の検査を新配置にも適用 |
| A 配布・E 出力 | main のライブ値、差分、揺れ、構図の配布を `main/stage/` にまとめ、E が `main/broadcast-source/`、`main/outputs/`、`outputs/`、送信専用部品を担当 | 既存 Browser の publish / clear に沿ってモデル、Variants、Dynamics、最新値、表示変換を配布し、途中開始時にも現在値を再送。プレビュー休止は窓への配送だけに適用。E の専用描画と送信資源は Spout2 有効時だけ作成。Browser、Spout2、Channel の停止は互いに独立 |

Wave 3 で A が共通 main、preload、Control、ビルド設定を接続する。B・E の操作部品と専用処理、C・D の公開関数を使う。出力のエントリーとネイティブ送信部品・ライセンスの同梱も統合時に確認する。3D の実装と手の追跡は含めない。

## 回帰で区別すること

- 現行の `onRuntimeExportChanging` は読込側の try より前に走る。旧設定の保存失敗は、モデル読込エラー時の解除と別に検証する。重複要求や終了にまたがる読込の完了が新しい宛先を上書きしないことも確かめる。
- `main/model-mapping-bridge-handlers.ts` と main の Stage Motion は入力プロファイルを非同期取得する。取得中に交換や解除が入る場合、古い値の送信や新しい値の消去を防ぐ。前者は C、後者は A が扱う。Channel の書込用スロットと直接指定先は交換・失敗で両方失効させる。
- ブラウザ接続時の休止と最後の切断後の復帰、窓を閉じたままの送信、出力ごとの再接続は分けて確認する。実機の速度、透過、受信、無瞬断はこの記録の判定範囲外。

## 独立レビュー（ループ 1 / 1）

**判定は Wave 0 A 合格。** 製品コードの変更はなく、今回の範囲に要修正事項はない。

- **設計適合**　[現行の棚卸し](../../../research/runtime-player-responsibilities.md)と起点 `b6f93390` の main、読込処理、終了処理を照合した。スロットと入力の寿命、交換時に解除する状態、再作成できるプレビューの区別が一致する。上表には旧配置、移動先と担当間の受け渡しがあり、後続 Wave の実装案を現行動作から区別できる。
- **テスト適合**　[追加した2件](../../../../../apps/runtime-player/src/main/runtime-player-main.test.ts)は、ready 前のロック取得と保存先変更を共通に確認する。1件目は起動復元から手動交換、失敗までを通し、読込中の Channel の両書込先とセッションの解除、成功時の再配布、失敗時の前回成功先の維持を検証する。2件目はプレビューの再表示と Control 終了を分け、保留中の保存を待ってから終了を再要求し、will-quit でサーバー停止を要求してロックを解放する順序を検証する。
- **独立再実行**　`apps/runtime-player` で `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` が成功。`node ../../node_modules/vitest/vitest.mjs run src/main/runtime-player-main.test.ts src/main/runtime-export-loader src/main/profile-slots src/main/startup-state src/main/window-management` は他担当の試験を含め 16 ファイル、90 件すべて成功。
- **裁量・未確認点**　自律役の一時スロットで実際の main と IPC ハンドラーを通し、Electron、モデル読込、サーバーの待受などを代替した。本人役を含む起動、交換の競合、保存失敗、ブラウザ接続中の休止・復帰はこの2件だけでは検証していない。実モデル、実配信環境、GPU は使用していない。
