# W5 B　発話52本の共通再生と待機の接触

2027-01-01。[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W4 の待機と視線](wave-4-b.md)に続き、[旧試作との対応表](../../../../../experiments/chappy-stage3d-motion/catalog/takes.json)を基に、44演技・52クリップ・注視先を含む63組の再生を検査した。発話ごとのコードは追加していない。

## 表情と口形の CPU 試験

[ホスト試験](../../../../../apps/player-3d/tests/host/test.ps1)を `./apps/player-3d/tests/host/test.ps1 -Catalog` で実行した。[全件試験](../../../../../apps/player-3d/tests/host/AutonomousCatalogTests.cs)は各 JSON を StageClip で復号し、試験用のライブラリから製品の StageAutonomous に渡す。StageAutonomousInbox、AutonomousDriver、StageMotion、ExpressionDriver を通して模擬メッシュの最終ウェイトを読む。承認・モデル能力と身体の解は別の試験で確認する。

- 63組を先頭から終端まで 40 Hz で再生した。組ごとに begin・play・end を与え、演技の余韻が終わり基本待機まで戻ってから次へ進めた。さらに、コンパイル後に1本の ID をメモリ上で無作為な別名へ変更し、同じ手順で確認した。配布ファイルは変更していない。
- 正式63組が14,796標本、別名が148標本、合計14,944標本で成功。5母音を1音ずつ開く、混合する、閉じるという固定入力を繰り返した。Mouth と Ink の各値が毎回入力と一致し、全22役が範囲内にあり、上下左右の拮抗する視線が同時に出ないことを確認した。移行後の14,031標本では閉眼、口角、驚き、苦笑、MouthFlat、視線などを各トラックの評価値と照合した。
- 各組への切り替えと同じ ID への再割り込みの計128回で、受理通番、cueMs、身体側に渡したクリップと時刻、切替時点の口角と笑い目の連続性、その後の進行を確認した。既存の7・19・22役、視線の反応と解除、同一描画内での取消、異常終了と隔離記録の試験も成功した。

## 身体と右手の接触

[身体試験](../../../../../apps/player-3d/tests/body/BodyTests.cs)を `./apps/player-3d/tests/body/test.ps1 -ExpectedSpeechCount 52` で実行した。発話52本、持続姿勢15本、一時仕草7本、指30節と発話をまたぐ52回の切り替えに成功した。全ての組み合わせを総当たりした結果ではない。

| 模擬骨格と描画頻度 | 足首位置の最大ずれ | 手首 IK 目標との最大誤差 |
|---|---:|---:|
| 基準身長 1.65 m の0.8倍、30 fps | 0.00012 mm | 0.00026 mm |
| 同1.15倍、60 fps | 0.00015 mm | 0.00034 mm |

実際の cinema-chin の終端で chin-dip を 800 ms 進めてから follow-line に切り替えると、模擬骨格で顎の接触の重みが 0.8 から 0.602518 まで下がった。[接触処理](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/ChinContact.cs)は、同じ持続姿勢で部分的な接触が変わらない場合に、前回の IK 適用前の上腕・前腕・手の回転から解き直すようにした。両条件で重みは 0.800000 のまま維持できた。W4 の固定撮影には仕草がなく、連続撮影にも同姿勢での仕草の中断はなかったため、既存の比較を維持した。

## 隔離版の実機試験

右手の修正を含む通常・隔離両構成の C# をコンパイルした。Unity 2022.3.22f1 Win64 と Spout2 SDK 2.007.017 で `./apps/player-3d/build.ps1 -Isolated -SpoutRoot <SDK>` が成功。出力 `apps/player-3d/local/build-isolated/Stage3D.exe` の `Assembly-CSharp.dll` は SHA-256 `90B3FDE01E94FC3B6CBFBA51C3782F6CBADF379CB6D9CE172C91CB33629D8296`。通常版、登録モデル、プロジェクト設定は変更していない。

[実子試験](../../../../../apps/player-3d/tests/autonomous-chin.mjs)は `node --experimental-transform-types apps/player-3d/tests/autonomous-chin.mjs` で実行。W1 の隔離配置にある22役のモデルと、実親の通信処理を使用した。単一ページで発話52本・待機22本を承認し、応答まで 3,706 ms。姿勢を 25,303.76 ms 保ち、chin-dip の 800.03 ms 後に follow-line へ切り替えた。通知は各1回で、切替前後184標本の接触はすべて 0.8、右腕のフレーム間角度差は切替時0度、区間最大 0.44937 度だった。正常終了を確認し、`apps/player-3d/local/chin-fPZaUx/` に要約、1,702行の記録とログを残した。これは接触重みと関節角度の測定であり、皮膚表面の接触距離は測っていない。

## モデルの能力と承認の分割

[配布データの照合](../../../../../packages/stage3d-format/Tests~/distribution.mjs)では親の loadStage3dMotionAssets・prepareApproval と子の StageMotionLibrary.Load を使った。[モデルの代替](../../../../../packages/stage3d-format/Tests~/DistributionTests.cs)には配布校正の ID・SHA-256・脚パスに合わせた模擬階層を用意した。脚または顎の校正が欠けた条件だけ、校正を一時複製して該当項目を除いた。実モデルでの外見の比較は[D の撮影](wave-5-d.md)で行う。

| 条件 | 再生可能な発話 | 再生可能な待機 |
|---|---:|---:|
| 22役、指・脚・顎あり | 52 | 22 |
| 19役 | 24 | 22 |
| 7役 | 0 | 2 |
| 指なし | 0 | 6 |
| 脚の校正なし | 0 | 2 |
| 顎の校正なし | 51 | 21 |

能力が不足すると対応する作品が候補から外れる。旧モデルで全作品が再生できるという意味ではない。使い捨ての複製で、承認後に発話1本を書き換え、別の1本を追加した。元の承認では発話51本・待機22本だけが有効になり、再承認で発話53本・待機22本となった。

単一ページでの CPU 読込は 2,876〜4,654 ms と親の応答期限5秒に近かった。[親の分割処理](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-approval.ts)に従来の64 KiBに加えて1ページ16件の上限を設けた。今回の承認は発話16件ずつの3ページ、発話4件と待機12件、最後に待機10件の計5ページとなる。模擬子を含む3ファイル計85件、型検査、実子試験の `--check` に合格。上記の実子の 3,706 ms は分割前の値で、分割後の通し試験は E が担当する。

分割後に `./packages/stage3d-format/Tests~/test.ps1 -Distribution` で UPM の Runtime/AOT 版 Newtonsoft.Json を指定して再検査し、上表の全件数と変更・再承認の結果が一致した。22役・全能力の5ページは順に 1,270、761、1,078、677、258 ms、合計 4,044 ms。全8条件40ページで最長の1ページは 1,581 ms だった。時間は Mono での StageMotionLibrary.Load の測定値で、親での処理、通信、描画を含まない。
