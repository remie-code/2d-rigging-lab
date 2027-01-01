# W4 B　待機姿勢・仕草と画面への視線

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)、[映画館版の合意](../../../architecture/stage3d-neutral-gaze.md)、[旧試作の測定条件](../../../experiments/stage3d-neutral-gaze.md)、[W3 の再生処理](wave-3-b.md)を引き継ぐ。

## 姿勢と仕草

- [StageMotionLibrary](../../../../../packages/stage3d-format/Runtime/Motion/StageMotionLibrary.cs) で持続姿勢と一時仕草にも身体・指・接触・視線を許可した。必要な役や校正が欠ける作品は候補から外す。[D の制作分](wave-4-d.md)は持続15本、仕草7本。画面を見る3姿勢の顔の基準や首の起こし方は姿勢に含め、他の文脈には一律に加えない。
- [StageAutonomous](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAutonomous.cs) で、子の起動中に増加する selectionSeq を比較する。接続中の owner から単独待機の 0 に戻れる。同じ場で同じ姿勢を選び続ける間はその経過時間を維持する。仕草が新たに選ばれれば同じ ID でも再生する。通信の失効後は同じ通番で姿勢だけを復元できる。
- [身体](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/AutonomousBody.cs) は持続姿勢の終端を保ち、その上に一時仕草の差分を重ねる。途中の解除や発話への移行では直前の姿勢・接触を引き継ぐ。姿勢や仕草からの発話には cueMs を使う。[顔](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousDriver.cs) では瞬きや口角と実際の母音を合成する。呼吸を模した周期運動は加えていない。
- [StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) は再生を開始して描画した一時仕草だけに autonomousGestureStarted を返す。発話が優先された場合、選択済みでも通知せず、発話後に残りを再開しない。先に別の選択が届いた場合、非対応の仕草、停止時も開始通知を出さない。

## 視線

1. [親](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-transport.ts)は画面への反応を左上原点の x・y と strength で渡す。子が supportsGazeEpoch を返した場合に限り epoch を付加できる。[通信](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageWire.cs) では従来の3項目と null も許容する。解除が次の値に上書きされても、世代が変わると古い注視先と反応待ちを破棄する。
2. [AutonomousGaze](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousGaze.cs) は採用した位置が変わってから 160 ms 後に反応を始める。[旧試作](../../../../../experiments/chappy-stage3d-motion/gaze/run.py)の 30 fps 時の追従率を経過秒で換算し、瞳は 0.58 から 0.15、顔は 0.008 から 0.075 に変える。画面右はモデルの左、画面上は上に向ける。頭の基準振幅は左右8度・上下6度、首はその55%とした。
3. 姿勢と仕草の gaze.xy を足し、視線の反射には `1 − gaze.weight` を掛ける。発話は従来の重み付き注視を維持する。明示注視の重みが1なら古い反応を消す。視線は閉眼分を減衰してから4方向の形状に分け、頭と首は右手の接触を解く前に動かす。顎への接触が強いほど頭の反応を抑え、完全接触で22%にする。旧試作で姿勢ごとに指定していた倍率のうち、腕を下ろした姿勢の68%は個別に設定せず、非接触時は共通の100%とした。

## 検証

| 対象 | 条件と結果 |
|---|---|
| 親の通信 | three-d-runtime、stage-three-d、wire の計84件と型検査が成功。新旧の子、真偽値以外の能力、ACK 待ちに上書きされた解除、世代0と最大安全整数、null を含む |
| [Format](../../../../../packages/stage3d-format/Tests~/test.ps1) | Unity 同梱と UPM 通常・AOT の各構成で303拒否例を含め成功。旧7役での任意の顔役、姿勢の終端保持、仕草の端点と範囲外の差分、校正・指の欠落、文脈条件・倍率を確認 |
| [Unity 通信](../../../../../apps/player-3d/tests/transport/test.ps1) | 旧3項目と任意の epoch をループバックで検査し、負・小数・範囲超過・null・文字列を含む44拒否例に合格 |
| [ホスト](../../../../../apps/player-3d/tests/host/HostTests.cs)・[顔](../../../../../apps/player-3d/tests/host/AutonomousFaceTests.cs) | 同じ仕草の再選択、通番の逆行、単独待機、同一描画までの上書き、発話競合、停止、7・19・22役の表情と母音、W3 の再割り込みと復帰を確認。30・60・120 fps で瞳と顔の時差、左右上下、強度、顎接触、明示注視、解除と世代変更の試験が成功 |
| [身体](../../../../../apps/player-3d/tests/body/test.ps1) | 発話6本・持続15本と仕草7本を模擬骨格で検査。姿勢保持、仕草、注視、発話割り込み、解除を確認。基準身長 1.65 m の0.8倍・30 fps で足首の最大ずれ 0.00012 mm、手首の最大目標誤差 0.00026 mm。1.15倍・60 fps で順に 0.00013 mm、0.00034 mm。実モデルの測定は D の比較撮影と区別する |
| 回帰 | 既存 `experiments/player-stage-phase3/motion/integration/{test,compile}.ps1` で追跡、喪失、復帰、30 Hz 入力と30・120 Hz 描画、両構成のコンパイルが成功。Unity の参照で通常・隔離両構成の C# もコンパイル成功 |

## 隔離ビルドの区別

Unity 2022.3.22f1 Win64、Spout2 SDK 2.007.017 で `./apps/player-3d/build.ps1 -Isolated -SpoutRoot <SDK>` を実行。出力は `apps/player-3d/local/build-isolated/Stage3D.exe`。通常版や登録済みのモデルは変更していない。

- A に引き渡した初版の `Assembly-CSharp.dll` の SHA-256 は `B3EF89B57E8430BC0D191AD3748A1E8D06DDE067530B3C1510807AB04E297817`。世代が切り替わると直前の顔の反応角度も1描画で0になる。
- その後、古い目標・遅延・瞳は即時破棄し、頭の表示角度だけを 360 ms かけて新しい反応へ移すように修正した。反対隅への切り替えを30・60・120 fps で検査し、約8度・6度からの切替時の頭の連続性、160 ms までの瞳の反射ゼロ、新しい方向への反応、各軸の変化が毎秒40度未満であることを確認した。明示注視が1の発話には従来の身体移行を使う。
- 最終版は同じ場所に再ビルドした。`Assembly-CSharp.dll` の SHA-256 は `F6021FED2EB86151307C19D5420BA28216A782C46825D5E9AF3C197CB0960F27`。両ビルドでフレーム・視点・投影・収まりの検査に合格した。[A の入力記録](wave-4-a.md)と[D の製品ソースを使う比較撮影](wave-4-d.md)は、隔離版の実行ファイルを経由した配信や OBS での受信とは検証範囲が異なる。
