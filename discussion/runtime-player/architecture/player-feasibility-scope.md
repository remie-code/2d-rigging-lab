# 配信で使える3Dの身体かを先に確かめる

2026-12-18 合意。[Stageの考え方](stage-and-runtime-boundaries.md)を実際のPlayerに適用する前に、[第1段階の技術検証](../implementation/orchestration/player-3d-feasibility-plan.md)を行う。

## 何が見えたら先へ進むか

いつものiPhoneで配信中のように話す。手を下ろしたRemieが話し、笑い、首を傾け、画面を覗き込む。正面へ戻ると髪とネクタイが少し遅れて落ち着く。これを本人が見て、今の2Dと同じように配信に連れていきたいと感じられるかが中心になる。

- **顔と体**　2Dで馴染んだ目線、瞬き、にっこり閉じ目、発音、身を乗り出す感覚を比べる。首を傾ければ、反対の肩にもその人の姿勢が出る。腰から近づけば、顎の下の首元が隠れる。構図を固定して体の変化を評価する。顔入力から直接観測できない肩や腕は推定だと区別する。
- **動かない時間**　元の立ち絵のように力を抜く。呼吸やわずかな重心の変化を許す。本人の意思と競合する相槌や新しい感情を勝手に足さない。
- **髪と服**　髪の輪郭、はね、肩との接触、戻り際を重視する。ネクタイは結び目だけが固定され、胸に当たる場所で垂れ方が変わる。VRChatで気に入った動きを基準にする。旧Playerの独自物理を採用するかは未決。スカートや尻尾はこの二つより優先度が低い。
- **配信**　WindowsでVRChatを起動せず、独立した3Dアプリを動かす。2D、3DそれぞれのSpout2送信を受け側で確かめる。最終的にはOBSの同じソースを使い続けられることが重要。実際の切替、Stageの送信元の維持方法、切替時の空白の許容範囲は統合時に扱う。

## 検証を小さく始められる理由

普段の2Dモデルはsecond-rigging-6-solのr2242。3Dはastra-3d-modelingで制作したRemie v1.7の結び目修正版。Unity側のウェイトや設定も含めて参照する。制作原本とVRChatの公開設定は変更しない。専用の取り込みで試せるので、汎用の取り込み画面や正式Exporterはここでは要らない。

既存のiFacialMocap資料は静止時や母音の値を調べるのに使える。首を傾けたあと、息をついて笑い、相手に顔を近づける間の速度や間合いを比較するため、本人の連続入力を一度収録する。手の追跡やチャッピーの3D演技を加える余地を残す。全身追跡やワールドは扱わない。

## 本人の時間を使う場面

1. 最初に計測ツールが動いたら、本人が普段の環境で一度だけ入力を提供する。以降は同じ動きを再生して見比べる。
2. Wave 1〜3ではこちらで比較・修正・再検証を進める。判断を後に回すと後続工程を広くやり直す場合だけ、比較資料と影響を添えて一つの判断を相談する。
3. Wave 4の後、本人が一度実際に動かす。自然に話している一続きの体験で判断できるようにする。性能の数表や個別工程の合否確認を本人の宿題にしない。

## 検証開始時に確認できたもの

2026-12-18のこのPCでの参照先。ファイルの存在を確認済み。動作結果は各Waveのレビューに残す。

| 対象 | 参照先 |
|---|---|
| 2D | `C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export/runtime-export.json` |
| 3D | `C:/workspace/remie/codex/astra-3d-modeling/output/experiments/remie-v15-unity-25/v31/Unity/Assets/Remie17Knot/` の `Remie17Knot.prefab` と `GarmentKnot.asset` |
| 制作時の記録 | `C:/workspace/remie/codex/astra-3d-modeling/discussion/character/remie-v17-vrchat.md` |
| 実行環境 | Unity 2022.3.22f1、OBS用の `C:/ProgramData/obs-studio/plugins/win-spout/bin/64bit/win-spout.dll` |
| 過去の入力資料 | `test_data/iFaceMocap/`。通常のUDP受信は49983番 |
