# Wave 3 A　Stageの選択・起動・構図・終了の独立レビュー

**判定　2回目で合格。初回の要修正事項は解消。** [計画](../../orchestration/player-stage-phase3-plan.md)・[合意](../../../architecture/stage-phase3-decisions.md)・[契約](w0-a.md)・[登録と子管理](w1-a.md)・[前段の実証](w2-a.md)を参照。基点 `121fa4cd` からのPlayer mainの差分と新規ファイル、主処理の試験、隔離した展開版の検査手順を確認した。Controlの表示と配布経路の詳細は別担当。Fの出力、Eの入力はStageとの接続を対象とする。

## 初回の差分と修正確認

- **別の人物が表示される再試行。** [Stageの選択処理](../../../../../apps/runtime-player/src/main/stage/stage-character.ts)をNodeで直接呼び、依存をテスト用に差し替えた。保存済みモデルAがある状態で未登録の2DフォルダーBの手動読込に失敗すると、再試行はAの登録IDとディレクトリを返した。修正後は確定した要求からBのディレクトリをmain内だけで保持し、同じ再現条件でBを返す。[回帰試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-character.integration.test.ts)は破損中に空表示を維持し、Bを修復した後はBを選び、Aの構図も保持することを検証する。
- **出力の切替。** Fから指摘のあった、旧要求の枠変更や送信開始を待つ間の再送を確認した。[モデル切替](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)は新要求の確定時点で [interrupt](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts) を呼び、起動中の子を取消し、Eの入力先を解除し、直ちに `setRuntime(null)` を開始する。枠変更待ちでは旧子に送信を許可せず、開始済みのONが遅れて通ればOFFと停止を待って次の2Dへ渡す。2Dは表示と記録後にも世代を確認して出力へ渡す。
- **既存の試験。** 初回は17ファイル251件中244件合格。[起動・終了試験](../../../../../apps/runtime-player/src/main/runtime-player-main.test.ts)の7件が旧契約と異なった。修正後は、選択前はSpout2希望ONでも停止、読込後に開始、再起動後に希望を復元することを確認する。Browserは再接続時に新しいモデルと調整値を同時に渡し、交換中は旧フレーム・モデルとも空であることを検査。追加された保存・表示ID、終了時の設定書込と停止待ちも確認した。修正後の同ファイルは23件すべて合格。

## 設計適合

1. [登録入口](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.ts)はControlのメインフレームと入力を確認し、2Dはフォルダー、3Dはmanifestを選ぶ。登録名・人物・種別とUUIDをControlへ返し、実パスはmainで解決する。[Stage別保存](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts)は同じパス・packageIdでも3Dを旧2Dの構図移行から除外する。未保存編集は元の登録UUIDに保持し、再試行時に表示中の子を維持する。
2. [交換処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts)は手動、復元、再試行を共通化し、取消、非対応の自律Stage、古い要求を切替前に区別する。3Dでは2D用payloadを空にし、登録情報を再確認して起動する。Controlには要求、表示中、保存済み、エラーを区別して通知する。読込失敗では別のモデルに切り替えない。
3. [子の制御](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-session.ts)は現世代の構図だけを反映し、同じ子の古い編集や同値の編集には新revisionで現在値を返す。プレビューの×で入力を解除せず、再表示も同じ子へ依頼する。3D中に隠れた2D窓から遅れて届く編集は無視する。入力ACK期限超過はControlへの警告とし、後着ACKで警告を解除する。
4. [Stageの終了](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)で新規配布を止め、進行中の交換、子の停止、出力の解放を待つ。停止応答が失敗した場合にも子のexitを照合し、未確認なら次の取得に進まない。[既存の終了処理](../../../../../apps/runtime-player/src/main/window-management/control-window-recovery.ts)と[slot解放](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)を併読した。通常終了と交換中の終了は同じ停止処理を待つ。親の強制終了・子のハング併発時の孤児防止はW4の対象。

## 独立CPU試験の再現

Windows、Node v24.19.0、Vitest 3.1.4。`apps/runtime-player` で実行する。Electron、実モデル、Unity、送信機、通常設定は使わない。

~~~powershell
node ../../node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=4 --minWorkers=1 src/main/stage/selection src/main/stage/framing src/main/stage/stage-model.test.ts src/main/stage/stage-output.test.ts src/main/stage/three-d/three-d-runtime.test.ts src/main/runtime-export-loader src/main/window-management src/main/stage-view-bridge-handlers.test.ts src/main/runtime-player-main.test.ts
~~~

修正後は**17ファイル254/254件合格**。[3Dの模擬統合](../../../../../apps/runtime-player/src/main/stage/selection/stage-three-d.integration.test.ts)で同じ登録の再読込、旧世代通知、起動失敗、保存再試行、遅延ACK、子の異常終了、交換中の終了、枠変更・送信開始待ちの新要求を確認した。別途、試験担当からPlayer全体で205ファイル、先行集計は1,700件合格、操作画面とEの修正後の最終集計は1,710件合格との報告を受けた。両回とも2件は `NEUTRAL_MOTION_MODEL_JSON` 未指定のためスキップ、型検査合格。

## 実機記録の独立照合

実機の記録は `experiments/player-stage-phase3/stage/local/` 配下。独立レビューではGPUやアプリを再起動せず、[起動・終了処理](../../../../../experiments/player-stage-phase3/stage/w3-player.mjs)と[試験シナリオ](../../../../../experiments/player-stage-phase3/stage/w3.mjs)、隔離版のmanifest、各回の `events.jsonl`、一時登録簿・slotの保存ファイルを照合した。対象は `player-ndlaks`（Node 24.19.0、Electron 42.4.1）。実ファイルのSHA-256とmanifestが一致し、mainには手動再試行先の保持・入力遅延の警告が含まれる。

| 対象 | SHA-256 |
|---|---|
| Runtime Player.exe | `4020a270c1ad64ea495e545e03b4199cb7761e581257c83fb5b5b65edc2839c3` |
| app.asar | `f513dda3859a8c0f9d12a84779a69121be7939957713db97260b4f8472b7aa9c` |
| out/main/main.js | `90ab9a3cabf702c6f407f89a9e69a42b4b2ceb248640e743c2425c01ec68f846` |

- **出力**　`w3-xcDDtY` / `frame/receiver/local/run-GROpMI`。PID 48304、37.123秒。2D→3D→同じ2Dを選択した。リポジトリ直下で `node experiments/player-stage-phase3/frame/w3/recheck.mjs w3-xcDDtY` を独立実行。Browserの既存タブ、新規、再読込、再接続で3D中の各2,073,600画素はRGBAすべてゼロ。既存タブは移動1回、接続を維持したまま復帰。Spout2は同じ名前、1080×1920、DXGI 28。BrowserとSpout2の各経路で2Dの往復前後のSHA-256が一致し、Spout2の3D受信画像はW2の中央静止画と一致した。最後に両出力OFFと送信名の不在を確認した。
- **3D実行ファイルの欠落**　`w3-wbTwMA`、PID 53692、13.462秒。隔離コピーに `resources/stage3d` が存在しないことを確認。2D単独で表示し、同じ人物の3Dを登録して選択したときはエラーと空表示になり、保存済み2DのIDを維持した。2Dを明示的に選び直して同じIDで復旧。2Dは両回とも `Stage rendered with diagnostics` という警告付きの描画完了で、警告の内訳は台帳にない。保存ファイルに失敗した3Dの構図はない。
- **3D単独から併用、再起動**　`w3-mg24Rc`、PlayerのPID 44376→50852、32.596秒。隔離UDP 58638で録測138件を送信し138件受信。初回の校正がrevision 2で成功し、切断後の保持と同じprofileでの有効な校正の復元を確認した。ドラッグ、ホイール、閉じる、非表示、再表示は同じUnity子18504。2D選択時に子が消え、同一の書出しIDでbundleを更新（SHA-256の先頭 `683ef8f1` → `f2d1131b`）して再選択すると子44624、3DのままPlayerを再起動すると子45128。3Dの登録UUIDは3回とも同じ。

構図は操作記録から独立に再計算した。540×800の窓内に1080×1920の枠全体を表示するため、窓の1画素は論理2.4単位。ドラッグの差分(48, 24)で移動は(115.2, 57.6)。次に中心から(16, −12)の位置を軸に1.1倍とすると移動は(122.88, 66.24)。実測の(122.880005, 66.24)と単精度の許容差内で一致した。再表示、再書出し後の再選択、再起動でも同じ値を保持した。slotの保存ファイルで3Dと2DのUUIDが異なり、2Dは1倍・移動ゼロ、最終選択は3Dであることを照合した。

3シナリオとも起動と終了のPIDが対応し、終了後のslot.lockは残っていない。旧ビルドの `w3-5lPRvP`（入力試験時のタイムアウト）と `w3-8EMe5g`（出力試験失敗）は受入の根拠から除いた。

[Eの独立レビュー](w3-e.md)と照合すると、正面合わせは先行の `w3-5lPRvP` と `w3-xp0r6B` で初回に失敗し、後者は再試行で成功した。受信側で150 msを超える空白、不正入力、2秒の期限超過は画面の文言が同じで、失敗原因は特定できない。最終版で初回に成功したのは1例で、初回成功率は未判定。

## 実機での再現と残課題

隔離したSpout2とUnityビルド、2Dの試験用Export、Bの同一IDによる更新前後の2組、Eの録測、pwshを用意する。各ローカル入力の場所は[試験スクリプト](../../../../../experiments/player-stage-phase3/stage/w3.mjs)を参照。リポジトリ直下で `node experiments/player-stage-phase3/stage/build-isolated.mjs` を実行して得たディレクトリ名を使い、`node experiments/player-stage-phase3/stage/w3.mjs player-ndlaks` 相当の事前検査後、末尾に `--outputs`、`--missing`、`--models` を一つずつ付けて直列に実行する。OSのファイル選択だけは指定した隔離ファイルを返す。通常環境での配信・OBS操作は含めない。

W4では同じ受信プロセスを維持した切替と残像・空白、連続再選択、異常終了、隣のStageの継続を確認する。W3のSpout2画像は各時点で個別に受信した。ここで示した秒数は試験全体の所要時間で、切替の空白時間とfpsは未判定。
