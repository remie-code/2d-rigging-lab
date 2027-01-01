# W3 B　発話演技の再生と割り込み

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)、[入力とモデルの契約](wave-0-b.md)、[演技の形式](wave-0-d.md)、[W2 の自律経路](wave-2-b.md)を引き継ぐ。

## 再生処理

- [StageClip](../../../../../packages/stage3d-format/Runtime/Motion/StageClip.Body.cs) が回転、指、身長比の腰移動、演技視線、右手と顎の接触を評価する。[StageMotionLibrary](../../../../../packages/stage3d-format/Runtime/Motion/StageMotionLibrary.cs) は発話作品の必要な役と校正を調べ、実現できる作品だけを返す。待機作品はこの段階では顔だけを扱う。
- [受信側](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageAutonomousInbox.cs) は受理した play ごとに番号を振る。[StageAutonomous](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAutonomous.cs) は同じ ID への割り込みでも時刻を取り直す。待機からの初回は先頭から、他の演技中や待機へ戻る 1,200 ms の間は cueMs から、受理後の経過時間を加えて再生する。begin と play の間に描画が挟まっても復帰途中を識別する。比較撮影では同じ処理に固定の乱数種と時刻を渡せる。
- [身体](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/AutonomousBody.cs) は切り替え直前の姿勢を採り、腰、胴、首、頭、指で異なる時間をかけて新しい動きへ移る。[両脚の IK](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/TwoBoneChain.cs) は校正した足首の位置を保ち、必要に応じて腰を下げる。[右手](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/ChinContact.cs) は頭に対する接触位置を引き継ぎ、保持してから解放する。解放中の再割り込みでも、その時点の位置と重みを採り直す。
- [顔](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousDriver.cs) は移行途中の表情も含めて faceMs で引き継ぎ、待機には 220 ms で戻す。視線は重みを掛けた符号付きの値を混ぜ、閉眼分を減衰してから上下左右に分ける。親の5母音と Ink には演技の移行時間を適用せず、閉口も受信値に従う。

## 検証結果

| 対象 | 条件と結果 |
|---|---|
| [Format](../../../../../packages/stage3d-format/Tests~/test.ps1) | Unity 同梱、UPM 通常・AOT の3構成で各283拒否例を含め成功。逆符号で表した120度の回転が 1/4 時点で30度となること、単位長、端点、欠落値、指、各移行時間、脚・指・顎の能力に応じた選別を確認 |
| [身体の CPU 試験](../../../../../apps/player-3d/tests/body/test.ps1) | 模擬骨格で接触途中・保持中・解放中の割り込み、待機復帰、校正なしの待機と、[代表6本](wave-3-d.md)の単独再生を全フレーム検査。基準身長 1.65 m の0.8倍・30 fps で最大足首ずれ 0.00012 mm、右手首の最大目標誤差 0.00014 mm。1.15倍・60 fps で順に 0.00013 mm、0.00017 mm。いずれも模擬骨格での計算値 |
| 同じ模擬骨格での部分接触 | 考え込みの 80/30 秒（接触が増加中、重み 0.4852965）と 166/30 秒（減少中、0.5075750）で笑いの cue へ移行。両条件で切り替え瞬間の接触重みの差が 0.00001 未満、関節位置の差が 0.1 mm 未満、回転差が 0.1 度未満 |
| [ホスト](../../../../../apps/player-3d/tests/host/test.ps1)・[通信](../../../../../apps/player-3d/tests/transport/test.ps1) | 同 ID の再割り込み、1描画以上空いた再開、復帰完了後の先頭再生、表情と視線の移行途中の閉口、通信の39拒否例を含め成功。顔の試験は模擬メッシュと身体の代替実装を使用 |
| 追跡とビルド | 既存 `experiments/player-stage-phase3/motion/integration/{test,compile}.ps1`、Unity の参照を使った通常・隔離両構成の C# コンパイルが成功。Unity 2022.3.22f1 Win64、Spout2 SDK 2.007.017、`./apps/player-3d/build.ps1 -Isolated -SpoutRoot <SDK>` で隔離版を作成。通常版や登録モデルの置換なし |

## 実機との照合

隔離版 `apps/player-3d/local/build-isolated/Stage3D.exe` を E へ引き渡した。初版の `Assembly-CSharp.dll` の SHA-256 は `4015B7D4350314FE87684EC7724CD7379D70FCB2563CBFB9908440FA30739394`。[隔離ログ](../../../../../apps/player-3d/README.md)で playSeq と clipMs を照合し、足首のずれ、接触の重み、右手首の目標誤差、部位ごとのフレーム間角度を確認できる。目標がないときも wristErrorMm は0になるため、保持時の誤差は contact が1の区間で読む。皮膚の接触や画面上の連続性はこの数値だけでは判定できない。実モデルの比較撮影は[D の記録](wave-3-d.md)、実アプリと Spout の測定は E の記録で扱う。

### 校正ファイルを開けなかった条件

E の最初の配置では校正ファイルへの絶対パスが271文字になり、子から profileIssue が返り、発話候補は空になった。モデル ID とバンドルの SHA-256 は校正と一致し、校正ファイルの SHA-256 も親の承認値と一致していた。

同じ校正ファイルを隔離領域に複製し、Unity 2022.3.22f1 同梱の Windows 版 Mono で検査した。絶対パスが165、189、225、251、258、259文字では 1,041 バイトを読めた。260、271文字ではディレクトリ列挙と属性の取得が通っても `File.ReadAllBytes` が `DirectoryNotFoundException` で失敗した。Format 側の読込と校正解析でも169、259文字で成功し、260、271文字で同じ失敗を再現した。E の実機試験では251文字へ短縮し、校正の読込と5演技・6クリップ・8組の取得に成功した。

[既定スロット](../../../../../apps/runtime-player/src/main/profile-slots/host-role.ts)と[格納先](../../../../../apps/runtime-player/src/main/profile-slots/slot-paths.ts)から、通常の相対位置は `slots/autonomous-default/stage3d-motions/profiles/<64桁のSHA-256>.json`。この環境の %APPDATA% 配下で Runtime Player を基点にすると165文字、開発用の @private-2d-rigging-lab/runtime-player を基点にすると189文字となる。試験は同じ長さの隔離パスを用い、普段のスロットには書き込んでいない。

[親の診断](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-approval.ts)を追加した。Windows で校正ファイルの絶対パスが UTF-16 で260単位以上あり、親が SHA-256 を付けて承認し、かつ子が profileIssue を返した場合に短い場所での再試行を案内する。親で分かるモデル ID の不一致とバンドル SHA-256 の不一致には個別の文言を返す。長いパスでの読込そのものは引き続き制約を受ける。模擬子の259・260・271文字、絵文字、未指定、成功、不一致を含む three-d-runtime・stage-three-d・wire の計81件と型検査が成功した。[E の記録](wave-3-e.md)で実機の条件と結果を区別する。

### 隔離版の記録方法の修正

E の初回収録と画像取得の頻度を下げた再収録で、描画記録が100 ms を超えて空いた8件は、いずれも直前の CSV 行が先頭から 4096n + 1024 バイトをまたいでいた。書き込み時間そのものは未測定であり、別途発生した口入力の失効とは分けて扱う。

[記録用バッファー](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/AutonomousLogBuffer.cs)を隔離版専用に追加し、描画中は 16 MiB までメモリだけに記録する。[終了処理](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs)で正常な stop と送信解放を確認してから新規の `.partial` へ一括保存する。ファイルを閉じ、指定された新規 CSV 名へ変更してから stopped を返す。切断や記録の容量超過では完成ファイルを作らない。保存失敗時は正常終了を返さず、作業中のファイルを集計対象から外せる。親の引数と環境変数は従来どおり。

[ホスト試験](../../../../../apps/player-3d/tests/host/HostTests.cs)で7,001行の全件一致、終了応答との順序、保存前にファイルが存在しないこと、既存ファイルの保護、中断、上限超過、保存時の競合による異常終了を確認した。通常・隔離の両構成で再コンパイル成功。変更は STAGE_ISOLATED に限定し、[D の比較撮影](../../../../../experiments/chappy-stage3d-motion/product/capture/capture.ps1)が定義する STAGE_HOST だけの構成には入らない。再ビルドで同じ位置に生成した隔離版の `Assembly-CSharp.dll` は `14210B51599C538F8FBE54C4524F21188145A20BAA52A7FF16DC24198F87162C`。E へ再試験用に引き渡した。

再試験 `7668c7b0-32d3-4d8a-9db3-ce79c11b193a` の終了時に完成した CSV は 1,868,658 バイト、5,953 標本。Unity で観測した nowMs の隣接差は最大 64.65 ms で、100 ms を超える空白は0件だった。受信機側の間隔と口入力の失効は別に E で評価する。
