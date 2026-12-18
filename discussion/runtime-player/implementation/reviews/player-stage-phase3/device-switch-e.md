# 試用版で3Dから2Dへ切り替えたときの入力

**判定　入力プロファイルがない試用版の初期条件で、受信中でも2Dへの配布が止まることを再現した。** [入力の組立試験](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)で、同じ受信器とモデルのまま一時既定を選ぶと、次のパケットを待たずに2Dのパラメータが出た。3Dで「Session only」と表示される正面合わせも同じ起動中は保持できた。本人の現在の設定は読んでいないため、本人環境の原因の確定まではできない。

## 本人が確認できること

2Dを表示し、受信中で「No profile」または「Needs input profile」と表示されていれば、**Input → Input Profile → Use Temporary Defaults** を押す。「Temporary」を確認し、プレビューに反映されるまで数秒待つ。受信の切断やモデルの再読込は不要。一時設定は次の起動時に選び直す。保存済みの入力プロファイルを使っている場合はその選択を保つ。2Dの「Look Forward」は正面だけを決める操作で、プロファイルは作成しない。

3Dの正面合わせが「Session only」なら、未設定から一時既定へ移っても3Dが参照する保存先IDはどちらも `null`。3Dに戻っても同じ基準を使える。**保存済みのプロファイルから一時既定や別のIDに変更した場合は別基準になる。** この場合は元の保存済みプロファイルを選び直すか、新しい選択先で正面を合わせる。

## 試用版とW5の試験条件

| 経路 | 起動時の入力設定と検証範囲 |
|---|---|
| [試用版の準備](../../../../../experiments/player-stage-phase3/stage/w5-candidate.mjs) | `setupData` は専用slotに3Dと2Dの登録に対応する構図、初回3D選択、配信枠と両出力OFFを準備する。入力プロファイルは作成せず、旧設定の自動移行も使わない。[W5のレビュー](w5-a.md)でも初期プロファイルは未保存。[改訂手順](w5-quickstart.md)で一時既定を選ぶ操作と「Session only」での基準保持を確認した |
| [W5性能計測](../../../../../experiments/player-stage-phase3/stage/w5.mjs) | `switch-dual` 以外の本人側は [prepareTracking](../../../../../experiments/player-stage-phase3/input/w3-playback.mjs) が空のslotに既定値を持つ保存済みプロファイルと有効IDを作成する。[入力再生](../../../../../experiments/player-stage-phase3/stage/w5-input.mjs)は2Dの有効・割当件数と受信件数を確認する。初期プロファイルがないまま2Dを動かす条件を通っていなかった |
| [W5切替試験](../../../../../experiments/player-stage-phase3/stage/w5-switch.mjs) | `switch-dual` は本人側の `prepareTracking` と計測用の `startInput` を通らない。静止した本人の2D→3D→2Dで送信と構図を確認する。顔の追跡を続けながら3Dから2Dへ切り替える条件は別に確認が必要だった |

## どこで止まるか

1. [モデル選択](../../../../../apps/runtime-player/src/main/stage/stage-character.ts)から[読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts)を経て、[Stage](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)は[3Dへの配布](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)を解除し、旧モデルの配布と履歴を消す。2Dの読込完了後に割当を適用し、最新の観測を再発行する。ここで追跡入力の受信器は作り直さない。
2. [入力プロファイル](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profile-bridge-handlers.ts)はファイルがなく有効なプロファイルもなければ `null` を返す。読込失敗時は警告付きで一時既定に切り替える別経路。モデルに対する[自動割当](../../../../../apps/runtime-player/src/main/models/two-d/mapping/live-mapping-state.ts)が成立していても、[2Dへの配布](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.ts)は `inputProfile === null` なら `liveParameters.clear()` で終了する。パケット数が増えていてもパラメータは出ない。
3. 一時既定を選ぶと[追跡側の組立部](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)が直近の観測を新しい入力設定で再計算する。[3D側](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-calibration-controller.ts)は保存済みで有効な設定だけに保存先IDを割り当て、[再接続](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.ts)で同じIDなら基準を初期化しない。

## 独立したCPU試験

Windows、Node v24.19.0、Vitest 3.1.4。Electron、受信器と3Dの送り先を模擬し、一時ディレクトリで実際の入力ハンドラー、プロファイル保存、2D割当と配布を通した。モデル選択は入力側APIの呼出しで代用。以下の3件を含めて24ファイル191件成功、型検査と対象試験の空白検査も成功した。

| 条件 | 結果 |
|---|---|
| プロファイル未設定 | 3Dの基準は頭のY軸3度。2Dの自動割当後、−10度と＋10度の観測が届いても最新配布はどちらも `null`。一時既定を選んだ直後に前の＋10度から `yaw=-10` を再発行した。その後も−10度と＋10度に対して＋10と−10が出た。3Dに戻すと同じ校正と新しい8度の観測が届き、受信器生成は計1回。再起動を模した再構成では3D未校正、2D配布なしに戻った |
| 既定値を保存済み | 一時既定を押さずに同じ2Dの変化を確認。再構成後も同じ保存IDで3Dの基準3度と2Dの配布を復元できた |
| モデルの頭の左右割当を明示OFF | 保存後に3Dを経て2Dへ戻し、一時既定を選んだ。割当は無効のまま、配布フレームには `yaw` キーが存在しなかった |

別途、メモリー上の入力設定と実ハンドラーを使い、未設定で2Dの正面合わせに成功しても有効プロファイルは `null` のままで、[表示判定](../../../../../apps/runtime-player/src/control/control-window-formatters.ts)は「No profile」「Needs input profile」になることを確認した。

~~~powershell
node node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json --pretty false
git diff --check -- apps/runtime-player/src/main/role-composition/input-subsystem.test.ts
Push-Location apps/runtime-player
$previous = $env:UPDATE_RESOLVER_GOLDEN
try {
    $env:UPDATE_RESOLVER_GOLDEN = '0'
    node ../../node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=3 --minWorkers=1 src/main/role-composition/input-subsystem.test.ts src/main/models/two-d/mapping src/preload/input-profile-three-d.test.ts src/control/input-page.three-d.test.ts src/main/controllers/tracking/input-profiles
} finally {
    $env:UPDATE_RESOLVER_GOLDEN = $previous
    Pop-Location
}
~~~

## 既定値を保存して配る場合の制約

[既定範囲](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-defaults.ts)を別の有効IDと表示名で登録する方法は、[形式検査](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-document-parser.ts)を通り、CPU試験でも2Dの駆動と3Dの保存に使えた。ただし、本人が測定していない値でも保存済みのため `rangeStatus=calibrated` と表示されることを別途確認した。頭位置の左右・前後2項目は未測定で、本人の母音参照も含まれず、[母音推定](../../../../../apps/runtime-player/src/main/models/two-d/mapping/runtime-parameter-frame.ts)には既定参照が使われる。

[保存処理](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-store.ts)は同じIDの内容を置き換え、有効IDも変更する。将来、試用版に初期値を入れるなら新規専用slotに限定し、既定値と本人の測定値が区別できる表示が必要。今回の復帰には、既存設定・選択・個別のOFFを変えずに済む一時既定を推奨する。通常版の挙動も変更していない。

## 実機との境界

A担当の隔離試験 `w5-c6s88g` / `run-GdZ1yf` の報告でも、同じUDP接続で2Dの自動割当18/18、入力設定が未設定の間は停止し、一時既定で17パラメータとSpout映像が復帰した。3Dの再選択でも校正版1を維持。この試行のStageの保存PNGは同一だったが、Aからローカル表示のみの別試験で配布連番86の時点からプレビューの変化を確認したとの報告を受けた。CPU試験で確認したのはパラメータの再発行までで、表示までの時間は測っていない。このレビューでは本人の設定、通常版、実試用版、配布物、制作原本、実機GPU、UDP 49983を使用していない。
