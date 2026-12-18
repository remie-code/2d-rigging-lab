# Wave 2 B　人物と姿の登録、選択、構図の移行

[実施計画](../../orchestration/player-stage-phase2-plan.md)・[引継ぎ基準](w0-b.md)・[Stage の入口](w1-a.md)・[合意事項](../../../architecture/stage-phase2-decisions.md)。パスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) を起点とする。Wave 2 の対象は専用部品。製品の起動・画面・入替への接続は Wave 3 の A が担当する。

**Wave 2 B は独立レビュー第3回で合格。** 登録簿 18 件、選択・構図 22 件、画面・IPC・preload・境界 25 件の計 65 件と型検査が成功した。欠損モデルを手動で先に開く場合の構図引継ぎと、保存失敗後の別モデルへの構図混入を修正した。保存できないまま終了すると、メモリにだけ残っていた識別情報は失われる。

## 保存と復元の単位

- [共有登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)は `<defaultUserDataPath>/character-registry.json` に人物と姿の ID を保存する。入力の役割やスロット名から人物を推定しない。同じ実フォルダ・同じ packageId なら、再書き出しで revision や hash が変わっても同じ姿。他のフォルダや別の packageId なら別の姿になる。同一の場所と ID で内容を別姿に差し替えた場合だけは再書き出しと区別できない。割当・揺れ・生理動作は従来どおり個別の指紋と署名で照合する。
- 書込時は組込みの `node:sqlite` の `BEGIN IMMEDIATE` で隣接する `.lock` を排他し、最新の JSON に差分を加えて固定名の一時ファイルから置換する。読者は確定済みの JSON だけを開く。重複登録では既存 ID を返し、別人物への暗黙の付け替えや古い画面からの同一人物の改名は拒否する。更新ごとに世代ファイルが増える初期案は取りやめた。改名は登録簿側の競合検証に用い、今回のパネルは登録と選択を扱う。
- SQLite に登録も格納すれば、排他と更新を一つのトランザクションで管理できる。今回は一覧を一括で読み、既存の設定と同じ JSON 形式で検証・退避できることを優先した。登録簿ファイルが存在しない新規状態と、破損で 0 バイトになった既存ファイルも区別できる。代わりに保存側が一時ファイルの管理と置換失敗の処理を担う。Windows で読者がファイルを開いている間は短く再試行し、上限に達したら旧版を残す。
- [スロットの文書](../../../../../apps/runtime-player/src/main/stage/framing/stage-framing-store.ts)は `<slotUserDataPath>/stage-selection/runtime-player.json`。選択した ID、姿ごとの基準構図、移行状態を一時ファイルからまとめて置換する。読み込めない文書や外部で変更された文書は上書きしない。
- [旧設定の読込](../../../../../apps/runtime-player/src/main/stage/selection/legacy-stage-selection.ts)では履歴なしとコピー失敗を区別する。tracking-default に不足がある場合、明示的な再試行時に残った内容が旧直下と一致する場合だけ旧直下の組を使う。異なる履歴を混ぜない。旧パスと構図はモデル検証前に保留として残し、検証後に実フォルダと packageId も記録する。登録後のスロット保存に失敗したら再試行で同じ登録を使う。保留中に別の姿を開いたときは、その選択や調整を優先する。
- 旧 startup にはフォルダしかない。欠損から戻ったモデルを最初に確認する時点では、同じフォルダの中身が過去と同じか判定できない。手動で先に開く場合も、初回は実フォルダを照合し、検証済みの packageId と構図を一緒に保存する。以後はこの組で照合し、本人の調整や明示的なリセットを優先する。

## Wave 3 A の接続手順

1. [Stage 初期化](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)で先行の `adoptRuntimePlayerLegacyDefaults` の失敗を記録する。窓の状態を読み込む前に `createCharacterRegistry(launch.defaultUserDataPath)` と `createStageSelection` を一度だけ作る。選択側に `defaultUserDataPath`、`slotUserDataPath`、`slotName`、`registry`、`legacyAdoptionFailed` を渡し、`await selection.initialize()` 後も終了シグナルを確認する。
2. 旧 startup への保存はやめる。旧 window-state は窓位置変更・終了時にも文書全体を保存するため、`selection.getStatus().protectLegacyWindowState` が真の間は [窓設定の保存](../../../../../apps/runtime-player/src/main/window-state/window-state-controller.ts)を抑止し、保存できていないことを知らせる。移行が保留でも手動で開けるようにする。
3. [Open と Restore](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-bridge-handlers.ts)と人物パネルの選択を一つの [select](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) へ通す。起動復元では `selection.getSelectedModelId()`、再試行では `await selection.retry()` 後の選択 ID を使う。選択なしと復元失敗を区別する。保留分だけの再試行で既に表示中の別モデルを入れ替えない。
4. 各要求の `resolveDirectory` の中で `selection.resolve(modelId)` を待ち、選択先をその要求に保持する。複数の要求で一つの「次のモデル」を共有しない。ロード直後に [assertStageModelMatches(expected, loaded)](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts) で packageId と実フォルダを照合し、相違があればモデル接続前に失敗を返す。手動 Open は既存ローダーで検証した `directoryPath`、`packageId`、`modelName: payload.summary.modelDisplayName` を `registry.register` に渡し、返った ID から選択を解決する。登録保存の失敗で旧来の手動表示まで止めない。未登録の表示中は旧 ID への構図変更を止める。
5. [モデルの交換](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)で旧 ID への構図変更を受け終え、`await selection.flush()` 後に次の構図を確定する。旧 ID を解除してから、要求が有効な間だけ `windowState.updateStageViewTransform` で基準構図を復元する。旧モデルに復元値を書き戻さないよう、変更の購読では表示中の ID と基準構図の変更だけを扱う。Stage Motion の一時変換、窓のサイズ、保存状態の通知を含めない。
6. 読込成功後の `remember` で `await selection.commitSelection(model)` を呼ぶ。書込の失敗は警告と再試行で扱い、読込に成功した姿を消さない。表示中の姿の ID と保存済みの選択を混同しない。構図の調整時は `selection.updateTransform(modelId, transform)`、終了時は進行中の選択保存を待ってから `await selection.flush()` し、スロット解放より先に完了させる。
7. [専用 IPC](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.ts) の `registerCharacterBridgeHandlers({controlWindow, registry, getStatus: selection.getStatus, retry, selectModel})` を窓のロード前に登録する。`selectModel(modelId)` は上記の選択処理へ渡す。`retry` は `selection.retry()` 後、モデルが未表示で選択を復元できたときに再読込する。`selection.subscribe(bridge.publishStatus)` の解除関数を終了時に呼ぶ。
8. [CharacterApi](../../../../../apps/runtime-player/src/preload/character-bridge-contract.ts) を Control の `RuntimePlayerApi.characters` に追加し、[createCharacterBridge()](../../../../../apps/runtime-player/src/preload/character-bridge.ts) を公開する。両役割の Overview に [CharacterSelectionPanel](../../../../../apps/runtime-player/src/control/selection/character-selection-panel.tsx) を置き、`api={window.runtimePlayer.characters}` と `runtimeExportStatus={runtimeExportStatus}` を渡す。「Choose Export & Register」で登録し、「Show on Stage」でこの Stage に表示する。もう一方は「Refresh Shared List」で一覧だけを更新できる。従来の Open と構図操作は保つ。

## 実装担当の確認

合成した Export と一時領域だけを使った。[登録簿の試験](../../../../../apps/runtime-player/src/main/characters/character-registry.test.ts) は 18 件成功。通常の一時領域でジャンクション、50 回更新、読込中の置換、ロック競合、保存エラー、[別プロセス](../../../../../apps/runtime-player/src/main/characters/registry-writer.fixture.mjs)の確定前後の強制終了を含めた。同梱の Electron 42.4.1 を `ELECTRON_RUN_AS_NODE=1` で使い、実装を直接読み込んで登録・改名・再読込も確認した。配布用ビルドを通した main の起動は接続後に確認する。

[選択・構図](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.test.ts) は登録簿の方式変更前に 14 件成功。[画面](../../../../../apps/runtime-player/src/control/selection/character-selection-panel.test.ts)・[IPC](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.test.ts)・[preload](../../../../../apps/runtime-player/src/preload/character-bridge.test.ts)・境界は 25 件成功。画面は静的描画と状態遷移を試験し、IPC は Electron と読込先を代替した。型検査は成功。最終版を通した結果は下記の独立レビューに記す。

## 独立レビュー（第1回）

**判定は要修正。** 既存の 57 件はすべて通ったが、欠損していた旧モデルを移行の再試行より先に手動で開くと、調整していないのに以前の構図を失う。

- **追加の再現試験**　`apps/runtime-player` で `node --input-type=module -` から上記の選択試験の合成 Export と実ローダーを使用。旧 X の倍率を 1.8 とし、X が欠損したまま初期化した。X を復旧し、同じ X を登録して `resolve` → `commitSelection` → `retry` と進めると、手動選択時も再試行後も倍率 1 で、警告と保留が消えた。[選択処理](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts#L182)が未検証の保留データから構図を引き継がず、初期値を保存する。そのため[再試行](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts#L144)では調整済みと区別できない。同じ X の確認後に旧構図を引き継ぎ、本人の新しい調整や別モデルの構図を守る回帰試験が必要。
- **設計・試験適合**　新規 16 ファイルを照合した。共有登録の重複排除、旧版を読む間の置換、別プロセスの追加・改名競合、排他待ち失敗、置換失敗、確定前後の異常終了と再開を確認した。固定名の SQLite 排他と JSON の併用は妥当で、50 回の更新後も 2 ファイル。スロット間の構図分離、旧文書の破損・コピー中断・片側保存失敗からの再試行、旧 ID の通知破棄、Control の送信元と引数の確認、画面での候補と選択の区別、遅れた一覧応答の破棄も確認した。
- **独立再実行**　`apps/runtime-player` で `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/characters/ src/main/stage/selection/ src/control/selection/ src/preload/character-bridge.test.ts src/runtime-player-boundary.test.ts` を実行。サンドボックスでジャンクション作成の 1 件だけが EPERM となり、通常の一時領域で同じ 6 ファイル 57 件すべて成功。`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` も終了コード 0。
- **未確認点**　画面は静的描画と状態遷移、IPC は代替した Electron で確認した。製品起動、実画面と交換・終了の結合は Wave 3 の範囲。本人の実設定と実配信は使用していない。

## 独立レビュー（第2回）

**判定は要修正。** 第1回の再現手順で、手動選択時も再試行後も倍率 1.8 を確認した。追加の 4 件は未調整、倍率 2.6 への変更、明示的リセット、保存成功後の同一フォルダへの別 packageId の差し替えを網羅する。ただし保存失敗直後の差し替えでは、別の姿に旧構図が渡る。

- **追加の再現試験**　第1回の `node --input-type=module -` 試験で、復旧した X を実ローダーと `assertStageModelMatches` で照合後、スロット文書を一時退避して `commitSelection` を失敗させた。文書を戻し、同じフォルダに別の `pkg_replacement` を作って登録・照合した。別の姿の倍率は再試行前、`retry` 後、再起動後とも 1.8 だった。再試行で警告は消えた。
- **修正条件**　[保存処理](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts#L105)が正常に完了するまで、保留中の実フォルダと packageId の組が `resolve` と `migrate` に伝わらない。初回移行と手動選択の双方で検証済みの組を保存失敗時にも保持し、別の姿は既定構図で開始し、元の X にだけ引き継ぐことを確認する。公開 API は今回の修正で変わっていない。
- **独立再実行**　第1回と同じ `apps/runtime-player` の Vitest コマンドを通常の一時領域で実行し、6 ファイル 61 件すべて成功。`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` も終了コード 0。実画面・実配信・本人の設定は未確認。

## 独立レビュー（第3回）

**判定は Wave 2 B 合格。** 第2回の保存失敗後に別の姿へ旧構図が渡る問題は解消した。追加の修正要求はない。

- **設計・試験適合**　[選択処理](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts)は検証済みの実フォルダと packageId を保存成功までメモリに保持する。構図の解決にもこの組を使い、移行再試行では保存を先にやり直す。[追加 4 件](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.test.ts#L273)で初回移行と手動選択の保存失敗、別の姿を選ぶ前後の再試行を確認した。元の倍率 1.8 と別の姿の調整値 2.4 は再起動後も分離された。
- **独立再実行**　第2回の `node --input-type=module -` による再現試験で、別の姿の倍率は再試行前後と再起動後すべて 1。警告は再起動後も続き、元の X を戻して再試行すると消え、X の倍率は 1.8 だった。第1回と同じ `apps/runtime-player` の Vitest コマンドを通常の一時領域で実行し、6 ファイル 65 件すべて成功。`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` も終了コード 0。
- **制約・未確認点**　検証後に一度も保存できずプロセスが終了すると、メモリだけに保持した識別情報は失われる。旧データにパスしかない場合、次回起動時に同じ場所の別の姿を識別できない。Wave 3 では交換・終了時の保存結果と警告表示を結合確認する。実設定・実配信は使用していない。
