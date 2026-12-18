# Wave 4　Stage の独立構造レビュー

**判定は合格。** 実装に参加していない Sylph が、作業ツリーの配置と依存から4問の所見を先に確定し、その後で[合意事項](../../../architecture/stage-phase2-decisions.md)、[計画](../../orchestration/player-stage-phase2-plan.md)、[比較図](../../../architecture/player-comparison/index.html)の更新前の案と照合した。Phase 2 の運用を妨げる構造上の欠陥は見当たらない。拡張時は機器名の固定と、複数箇所での2D形式への依存を考慮する必要がある。

## コードだけでたどった4問

パスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) 起点。追いやすさは、入口から責務を特定するまでに必要だった読み分けで評価した。

### 1. Stage はどこで生まれ、どこで終わるか

**追いやすい。** `main/main.ts` → [runtime-player-main.ts](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) → [stage/runtime-player-stage.ts](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) の順に読める。役割とスロットが決まり、ロック取得と保存先変更が成功した後、`createRuntimePlayerStage` が一つ呼ばれる。非同期の初期化は Electron の ready 後。トップの `stage/` は表示側で、Stage の所有者は `main/stage/` にいる。

Control を閉じると `stage-windows.ts` と `main/window-management/control-window-recovery.ts` 経由で終了を要求する。プレビューだけなら閉じて再表示できる。終了は2段階ある。

1. `before-quit` で初期化と配信を止め、モデル交換を無効化する。入力切断、プロファイル・選択・構図と窓設定の保存、出力の停止を待って再度終了を求める。
2. `will-quit` で `stage.dispose()` がトレイ等を片付けて Channel の終了を開始し、main が finally でスロットを解放する。Channel の `server.close()` は完了を待たない。全終了処理を理解するには `dispose()` と `handleBeforeQuit()` の両方を読む必要がある。

### 2. 姿を交換すると何が残り、何が切れるか

**役割ごとに一段掘る必要がある。** [stage-model.ts](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) の `clearModel` と `onRuntimeExportLoaded` が入口。`clearRuntimeExport` の中身は [input-subsystem.ts](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts) にある本人用・自律用の2実装で異なる。

| 範囲 | 残るもの | 切り離す、または読み直すもの |
|---|---|---|
| Stage・人物 | スロット、窓、共有登録、各モデルの保存済み構図 | 表示中のモデルとの関連を解除し、検証後にそのスロットとモデルに対応する位置・倍率を適用 |
| 本人 | 入力接続、最新の観測、プロファイルと一時的な正面合わせ | 2Dの割当、体の追従・母音の履歴。新しい割当で同じ観測を再評価 |
| 自律 | 開いている Channel と接続、指示を扱うストア、接続側のニュートラル文脈 | スロットと直接指定の両宛先、タイマー、直前値、曲線、発話・動作の再生状態。新しい身体へ再接続 |
| 表示・出力 | 有効な出力の購読、Browser の接続先、スロット由来の Spout2 送信名 | 旧モデル、差分選択、揺れ・生理設定の適用状態、最新フレーム、表示の追従履歴 |

[読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts)は交換の確定部分を直列化し、遅れて届いた結果を `isCurrent()` で除外する。選択の取り消しでは旧モデルを外さない。交換開始後の読込失敗では旧宛先を解除したままエラーにする。手動で開いたモデルを共有登録できなかった場合は表示を維持して再試行できる。登録の失敗とモデル読込の失敗は区別されている。

見落としやすいのは `main/stage/stage-channel.ts` の `setChannelModel(null)` と `controllers/autonomous/control-channel/control-channel-overlay-store.ts` の `clearAll()` の違い。前者は書込先を外し、後者は旧モデルの演技を消す。接続側の `NeutralChannelState` は別の寿命を持つ。フレームの適合判定は `shared/stage-live-parameter-frame-match.ts` がパッケージ、版、読込時刻の3項目で行う。

### 3. 3D Runtime をどこに追加するか

**責務の置き場は明確。実行方式はコードからは決まらない。** 本人の [TrackingDrive](../../../../../apps/runtime-player/src/main/controllers/tracking/tracking-drive.ts) は頭の位置・回転を含む観測と校正を保持し、自律側の [AutonomousDrive](../../../../../apps/runtime-player/src/main/controllers/autonomous/autonomous-controller.ts) は合成済みの意味値を渡す。形式ごとの身体への変換は `main/models/two-d/mapping/` の隣、評価・描画は `runtimes/two-d/` とは独立した実装が自然に見える。

現状は汎用の Runtime 登録口がない。`main/characters/character-registry.ts` の登録には形式の識別子がなく、`stage-model.ts` と `stage-channel.ts`、`role-composition/input-subsystem.ts` が2D Export や割当に依存する。`stage-output.ts` の配布契約も Browser サーバーの型から取っている。プレビュー・Browser・Spout2 の各描画入口は2Dレンダラーを直接参照する。新形式を加える際は Stage での形式選択、起動・終了、入力の渡し先、出力の切替を合わせて設計する必要がある。

### 4. 入力機器をどこに追加するか

**入口は明確。変更範囲は最も見落としやすい。** `main/controllers/tracking/input-adapters/ifacialmocap/` と並べて受信・解析・正規化を実装し、`input-bridge-handlers.ts` で受信器、`input-session-state.ts` で解析・正規化を選ぶ。観測値を同じ形にできれば、`captureTrackingObservation` 以降の対応付けを再利用できる。

機器固有の仮定はほかにもある。`input-connect-request-validation.ts` は他の入力元を拒否し、`preload/input-tracking-frame-contract.ts` は入力元と UDP を固定している。`input-profiles/` の保存先と読込検証、入力・校正の preload 契約、`control/input-page.tsx` の表示も確認が必要。第2の機器を導入する際は、機器ごとのプロファイルを混同しないよう、この範囲をまとめて扱う。

## 比較図の旧案との差

比較元は Wave 4 更新前の `architecture.js`、`flows.js`、`app.js`。旧案と実装で、1 Player に1 Stage、人物の共有と選択・構図の分離、2Dの評価を各描画先で行う方針は一致した。

| 旧案の表現・配置 | 実装で確認できる差 |
|---|---|
| Editor から登録、表示開始時に出力へ接続 | Control で書き出し済みのフォルダを指定。手動で開いた場合や旧設定の移行でも登録する。Stage は出力復元を先に開始し、Control の `restoreLastDirectory` を通じてモデルを復元する。後から接続した出力には現況を再送する |
| 前回フォルダへの依存を解消、モデル読込を `main/models/two-d/` に移す | `main/startup-state/` は旧設定移行で参照する。通常の選択はスロット内のモデルID。登録は実パスと packageId の組で照合する。読込と検証は `main/runtime-export-loader/`、身体への変換は `main/models/two-d/mapping/` |
| `main/controllers/autonomous/channel/` に集約 | 実装は `main/controllers/autonomous/control-channel/`。通信契約は `main/control-channel/contract/`、接続の所有は `main/stage/stage-channel.ts`。2Dに値を渡す部分は `main/models/two-d/mapping/autonomous-frame-heart.ts` |
| `outputs/preview/`、`outputs/browser/`、`main/outputs/browser/` | 表示入口は `stage/stage-window-app.tsx` と `stage/browser-source/`。サーバー本体は `main/broadcast-source/`、経路の開始・停止は `main/outputs/browser-source-output.ts`。2D評価と描画を `runtimes/two-d/{evaluation,renderer}/` で共有 |
| `main/outputs/spout/` | `main/outputs/spout2/` が非表示の専用描画窓と送信ヘルパーを管理。`outputs/spout2/` が描画し、`apps/runtime-player/native/spout2/` が送信を担う。プレビューの休止・再表示から独立 |
| Phase 3 の Unity Runtime | 図では別アプリ `apps/runtime-player-3d/` を想定。コードから推測した描画責務の分離と整合する。実プロセスの配置と通信方法は Phase 2 のコードだけでは特定できない。Browser は引き続き2D向けで、図の3D共通出力は Spout2 |

## 確認範囲

`rg --files apps/runtime-player` で配置を確認し、`rg -n` と `Get-Content` で上記の呼出先、型、解除処理を追った。照合後に `main/runtime-player-main.test.ts`、`main/stage/stage-model.test.ts`、`main/stage/stage-output.test.ts`、`controller-two-d-integration.test.ts`、`runtime-player-boundary.test.ts` の対象も確認した。これは静的レビューであり、テストの再実行や実機の計測は行っていない。両出力の併用負荷、連続運転、透過・再取得の実測は[同じ Wave の検証記録](./_map.md)を参照。3D切替時の無表示時間や実配信の余力はこの判定に含めない。
