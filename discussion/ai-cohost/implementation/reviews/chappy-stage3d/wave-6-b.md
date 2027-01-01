# W6 B　3D接続の中断と復帰の独立レビュー

2027-01-01　**W6 Bは合格。** [実施記録](../../waves/chappy-stage3d/wave-6-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W0の入力契約](../../waves/chappy-stage3d/wave-0-b.md)、[W5の再生処理](../../waves/chappy-stage3d/wave-5-b.md)と照合した。Bの親側実装と試験、Aの選択・復帰処理との接続を確認した。

## 切断と二重起動の防止

- [接続管理](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)は現所有者の異常を一度だけ受け付け、自律入力を閉じて解除関数を呼んでから復帰判断へ渡す。非同期の入力準備が中断後に完了しても解除される。旧子のプレビュー、視点、入力遅延、再度の異常通知は新しい所有者に作用しない。旧子の終了を確認できない場合は次の起動を拒否する。
- [Stage側](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)は自律入力の接続異常に限り、現在の画角で再接続する。[選択処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts)は再接続した子に失敗処理だけを渡す。再度の異常は手動再試行に移り、選択変更・停止・終了は進行中の復帰を取り消す。追跡側の出力と入力の開始順は維持される。
- Vitestのthree-d-runtime、stage-three-d、wire、stage-three-d.integration、runtime-spout2、output-runtime、stage-modelの7ファイル180件と型検査を再実行し合格。Node模擬子の切断・異常終了時に未送信入力が消え、同じ送信名と画角で新子を再認証して再承認し、入力通番1から開始できた。自動復帰の回数は選択の統合試験で確認した。

## 子の終了と既存の動作

- [Host](../../../../../apps/player-3d/tests/host/AutonomousLifecycleTests.cs)を含む `test.ps1 -Catalog` に合格。承認途中・出力開始中・送信中の切断、出力解除中の入力失効、解放失敗と期限超過を確認した。停止処理後に保留入力で描画・送信・仕草通知が増えず、正常終了時のみ記録が確定した。新規インスタンスは旧子の承認ID、口、姿勢、仕草、視線を引き継がなかった。
- [通信試験](../../../../../apps/player-3d/tests/transport/test.ps1)はUnity同梱とUPM通常・AOTの3構成で各47拒否例を含め合格。身体の模擬2体で発話52本・持続15本・仕草7本、顎の接触0.8を再確認した。[既存追跡試験](../../../../../experiments/player-stage-phase3/motion/integration/test.ps1)の喪失・復帰、30 Hz入力と30・120 Hz描画、通常とリプレイの両構成のコンパイルも合格した。

## W5の待機1標本

[W5実機記録](../../waves/chappy-stage3d/wave-5-e.md)の `e0302339-c36d-44ab-a680-757cda3ad5a9/motion.csv` を再集計。21→22、33→34でquiet-rest、59→60でsit-tallが各1標本入り、入力は有効だった。前後の発話標本間は順に34・34・33 ms。待機と次の発話の最初の標本で記録された各部位の角度差は0度だった。

[再現試験](../../../../../apps/player-3d/tests/host/AutonomousCatalogTests.cs)では3組のbeginとplayの間に描画を挟む場合だけ待機IDが現れた。6条件で次の演技がcueMsから始まり、固定口形で模擬メッシュの22役が切替時に連続した。実機でのIPC到着順や映像の印象までは特定できない。今回の再試験はCPUとループバックで行い、W6の実アプリとSpoutの通し試験はEが担当する。
