# Wave 3 B　Stage 起動から再起動までの設定移行

[計画](../../orchestration/player-stage-phase2-plan.md)・[保存の比較基準](w0-b.md)・[部品と接続手順](w2-b.md)。試験は一時ディレクトリに作った旧設定と合成の Runtime Export を使う。本人のプロファイルや実モデルは読み書きしない。

**Wave 3 B は独立レビュー第2回で合格。** 結合 16 件を含む 87 件、追加の隔離試験 3 件と型検査が成功した。修復した窓設定が終了時に消える問題と、手動で先に開いたモデルの既定構図が旧構図を上書きする問題を修正した。

## 判定の範囲

[createRuntimePlayerStage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) から実際の設定読込、登録簿、モデルの検証・交換、構図の変更、終了処理を通す。窓と IPC の呼出元はテスト側で用意する。起動した二つの Stage に別々の保存先を与え、登録だけが共有されるかを確かめる。ユーザーによる画面操作、実プロセスでの二人の同時運用、実配信の確認はこの試験に含めない。

[試験用の起動処理](../../../../../apps/runtime-player/src/main/stage/selection/stage-character.test-support.ts)では、同一プロセス内で役割ごとの窓・ダイアログ・IPC の宛先を分離した。実際の [Control 用 API](../../../../../apps/runtime-player/src/preload/character-bridge.ts) と [Stage の選択処理](../../../../../apps/runtime-player/src/main/stage/stage-character.ts) を使い、Browser と Channel の待受を代替した。構図の遅延保存タイマーを進めずに交換・終了し、処理が待機中の変更を書き出すことを確認した。[合成 Export](../../../../../apps/runtime-player/src/main/stage/selection/stage-export.test-support.ts) は Wave 2 の単体試験と共有する。

## [結合試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-character.integration.test.ts)で比較したもの

| 操作 | 観測内容 |
|---|---|
| 旧直下の X を取り込み、Y を登録し、X と Y を交換して終了 | X の倍率は旧値 1.8 から 2 に調整。初見の Y は既定構図。X に戻すと倍率 2 が Stage 窓へ送られた。Y を最後に倍率 4 へ調整して直ちに終了し、再起動後も Y が 4 で復元された。旧直下の起動・窓・入力・Browser 設定の内容は一致した |
| 本人と自律が並行して X、Y を登録し、両方で X を表示 | 同じ 2 件を参照し、X の倍率は本人 2、自律 3。本人だけ Y に替えて終了しても自律は X のまま。再起動では本人 Y が 4、自律 X が 3。本人を X に戻すと本人 2、自律 3 |
| 本人の選択文書だけを破損させて保存 | 読込済みの X を保持し、Control に警告。自律は倍率 3 を保存できた。本人側は破損ファイルを上書きせず、修復後に再試行すると倍率 2 を保存・復元できた |
| 共有登録簿の一時ファイルを作成できない状態で Y を手動 Open | Y を開いて調整でき、登録未完了を警告。書込先の復旧後に再試行し、X は倍率 2、Y は別の ID で倍率 3 を保存 |
| 同じフォルダを別 packageId に差し替え、次に元の packageId で再書き出し | 差し替えた姿はプレビューへ送信しない。元の packageId の revision 2 は同じ登録 ID と倍率 2 で再読込 |
| 旧 X がなく、Y を手動で開き、再起動後に X を復旧 | 再試行だけでは Y と倍率 3 を維持し、表示窓への構図変更なし。X を選択すると旧倍率 1.8 を表示窓に送信 |
| 旧起動文書または旧窓文書が破損。別試験でコピー先が空ディレクトリ | 終了時の保存から旧データを保護。文書の修復後、または不完全なコピーの明示的な再試行後に X と倍率 1.8 を復元 |
| 旧窓文書に既定値と異なる窓位置、最前面と Stage Motion を保存し、破損状態で起動してから修復 | 修復した文書を窓管理へ渡し、終了後のファイルで保持を確認。修復待ちの間に手動で動かした窓、最前面の切替、Stage Motion の反応の変更はそれぞれ優先 |
| 旧起動・旧窓・移行済み選択のどれかを破損させ、手動で X を開いてから修復 | 手動表示の既定構図を本人の調整と区別し、未調整なら再試行で倍率 1.8 と移動量 (12, -9) を表示窓と次回起動に反映。既定値に明示的にリセットした場合はそのまま維持 |

## 修復時の処理

旧起動・旧窓の組を検証できた時点で [onReadLegacyWindowState](../../../../../apps/runtime-player/src/main/stage/selection/legacy-stage-selection.ts) が窓の設定を Stage に渡す。履歴がない場合も窓の設定は復旧できる。未調整の手動表示では、[選択処理](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts)が暫定的な既定値を編集履歴として扱わず、[選択文書](../../../../../apps/runtime-player/src/main/stage/framing/stage-framing-store.ts)に保存できる場合は `provisionalView` で区別する。選択文書そのものが破損しているときは上書きしないため、保存が復旧するまでの手動調整は同じプロセス内だけで保持される。

## 独立レビュー（第1回）

**判定は要修正。** 旧窓文書が壊れた状態で起動し、同じ起動中に文書を修復して再試行すると、モデルと構図は戻るが、終了後に修復した最前面と Stage Motion の設定が失われた。

- **再現**　`apps/runtime-player` で `node --input-type=module -` から `vitest/node` の `startVitest` を使用した。Vite の変換でメモリ上だけの [旧窓文書の破損試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-character.integration.test.ts#L247)に、最前面と Stage Motion をともに有効とした旧設定、再試行後の終了とファイルの再読込を追加した。対象 1 件が失敗。倍率 1.8 の復元後、両設定は `true` から `false` になった。Stage の窓位置とサイズも変化したが、模擬窓の `getBounds()` が固定値を返すため、実画面での位置は判定していない。
- **原因と修正条件**　[旧文書の再読込](../../../../../apps/runtime-player/src/main/stage/selection/legacy-stage-selection.ts)で構図を取得して保護を解除しても、[Stage 初期化](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)時に作った[窓設定の管理処理](../../../../../apps/runtime-player/src/main/window-state/window-state-controller.ts)は読込失敗時の既定値を保持し、終了時に文書全体を書き出す。A 側で修復した設定の上書きを防ぎ、B 側で既定値と異なる旧設定を使って再試行と終了後の保持を確かめる必要がある。
- **設計・試験適合**　対象 4 ファイルと Stage の起動、選択、モデル交換、保存、終了処理を照合した。旧直下の原本保持、交換時と即終了時の構図保存、Stage 窓への表示要求、二つの役割での共有登録と選択・構図の分離、片側保存失敗時の警告、登録失敗時の手動表示、欠損からの再試行、別 packageId の拒否と再書き出しの復元を確認した。
- **独立再実行**　同じディレクトリで `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` が終了コード 0。`node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/stage/selection/ src/preload/character-bridge.test.ts src/control/selection/` は既存の 5 ファイル 46 件すべて成功し、結合試験 9 件を含む。上記の追加再現はこの件数に含めていない。
- **制約**　合成 Export と一時領域で試験した。二つの Stage は同一プロセス内で窓や IPC を分離した。実画面の描画、別プロセスでの同時運用、本人の実設定・実モデル・実配信は対象外。

## 独立レビュー（第2回）

**判定は Wave 3 B 合格。** 第1回で失われた最前面と Stage Motion は、修復後の終了と再起動を経ても保持された。追加の修正要求はない。

- **修復と保存**　[旧設定の読込](../../../../../apps/runtime-player/src/main/stage/selection/legacy-stage-selection.ts)から [Stage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) を通じて[窓設定の復旧処理](../../../../../apps/runtime-player/src/main/window-state/window-state-controller.ts)へ検証済みの文書が渡る。終了後のファイルで両窓の位置とサイズ、最前面、Stage Motion を確認し、再起動時の模擬窓と設定も照合した。履歴なし、起動・窓のどちらかだけのコピー中断、修復待ちの窓移動・最前面の明示的な変更・反応値の変更も確認した。
- **手動選択と構図**　未調整の構図を `provisionalView` で区別し、移行完了時の構図欠損や不正な印は拒否する。[選択試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.test.ts)と[結合試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-character.integration.test.ts)で旧設定と選択文書の破損時の保護、未調整時の倍率 1.8 と移動量の復元、明示的な変更・リセットの優先を確認した。
- **独立再実行**　`apps/runtime-player` で `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` が終了コード 0。`node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/stage/selection/ src/preload/character-bridge.test.ts src/control/selection/ src/main/window-state/` は 7 ファイル 87 件すべて成功。選択 41 件、結合 16 件、窓設定 15 件、Control・IPC・preload 15 件。
- **追加検証**　第1回と同じ `node --input-type=module -` と `startVitest` で結合試験にメモリ上だけの 3 件を追加し、全件成功。旧窓・旧起動・選択文書をそれぞれ破損させ、X を手動で開き、Y に替えて倍率 3 に調整してから修復した。再試行と再起動で Y が 3、X に戻すと 1.8。両窓の保存内容と最前面・Stage Motion も維持された。この 3 件は上の 87 件に含めていない。
- **制約**　選択文書自体が読めず、修復前に終了した場合はメモリ上の未保存の変更が失われる。修復した窓位置は再表示時に適用される。検証は一時領域、合成 Export、模擬窓と IPC で行い、実画面・別プロセスでの同時運用・本人の実設定や実配信は使用していない。
