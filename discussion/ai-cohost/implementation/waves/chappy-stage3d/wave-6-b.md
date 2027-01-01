# W6 B　3D の切り替えと切断後の復帰

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W0 の契約](wave-0-b.md)に沿って、旧プロセスの終了、入力の破棄と再起動、発話の切り替えを確認した。Unity 側の製品コードに変更はなく、再ビルドせず[W5 の隔離版](wave-5-b.md)を使用できる。B の W6 試験は模擬子・CPU とループバックで行い、実アプリと Spout の通し試験は E が担当する。

## 旧プロセスを終了する順序

1. [親の接続管理](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)は選択の中断や現在の子の異常を検知した時点で自律入力を閉じ、入力の解除関数を呼ぶ。入力の準備中に中断された場合も、後から返った解除関数を実行する。選択の保存待ちや出力の切り替え中にも旧子からの遅い通知を新しい選択に渡さない。実行時の接続異常を StageConnectionError で区別し、現所有者の復帰判断へ渡す。
2. [親の終了処理](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-session.ts)は未送信の入力を破棄してタイマーを止め、出力解除の応答を待って stop を送る。[子の出力処理](../../../../../apps/player-3d/Unity/Assets/Stage/Output/StageSender.cs)は送信中の転送を解放するまでポーリングを続ける。出力だけを止める場合にはプレビューの描画が続く。新しい描画の Spout 転送は停止し、入力の更新が250 ms を超えて途絶えると親からの口形・待機指定・画面目標は失効する。
3. [StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) は stop または切断を処理した後、保留中の入力や演技を新たに描画せず、送信の解放を待つ。正常な stop だけが解放後に隔離ログを確定し、stopped を返す。解放失敗または停止開始から2秒を超えても解放できない場合は異常終了する。解放未確認の描画先をプロセス終了前に破棄しない。
4. [通信](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageTransport.cs)が途絶えたときは子自身が送信を解放する。切断から3秒経っても処理を閉じられない場合の保険として、Windows の実子には自プロセスの強制終了処理がある。親は正常応答と終了を確認し、異常時も終了未確認のまま同じ送信名で別の子を接続しない。新しい子では認証と最終ページまでの承認をやり直す。

## 試験

- 親は `apps/runtime-player` で Vitest の three-d-runtime、stage-three-d、wire、stage-three-d.integration、runtime-spout2、output-runtime、stage-model の計7ファイル180件と `tsc --noEmit -p tsconfig.json` に合格した。追加した[接続の単体試験](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.test.ts)6件と[Node 模擬子の試験](../../../../../apps/runtime-player/src/main/stage/three-d/three-d-runtime.test.ts)2件では、旧子の応答待ちの口形・仕草と異常終了や切断が重なる条件、終了確認、同じ送信名・画角での再認証と新規入力を確認した。選択側の1回の復帰と出力権限も回帰対象に含めた。
- [ホスト試験](../../../../../apps/player-3d/tests/host/AutonomousLifecycleTests.cs)を含む `./apps/player-3d/tests/host/test.ps1 -Catalog` が成功。ページ途中の切断、待機と発話の表示、出力解除中の入力失効、送信の開始中・送信中の切断、解放の失敗と期限超過を模擬した。停止直前の未描画入力で新たに描画・送信・仕草通知が起きないこと、正常終了時だけログが確定することを確認した。再起動を模した新しいインスタンスには旧子の口形、待機、仕草、視線、再生通番、承認途中の ID と旧子だけの ID は引き継がれず、低い番号から新しい入力を受け付けた。
- [通信試験](../../../../../apps/player-3d/tests/transport/TransportTests.cs)を `./apps/player-3d/tests/transport/test.ps1` で実行。Unity 同梱と UPM Newtonsoft.Json 3.2.1 の通常・AOT の3構成で各47拒否例を含め成功。ループバック接続で最終承認前のフレーム、別セッションのイベント、stop 後の入力を拒否した。再生中の cancel を途中まで送って切断し、次の接続は新しい hello・configure・activate を経て空の状態から始まった。切断監視の試験では終了コールバックを計数する。
- `./apps/player-3d/tests/body/test.ps1 -ExpectedSpeechCount 52` は模擬骨格で30・60 fps の発話52本・姿勢15本・仕草7本と、顎の接触0.8の保持に合格した。既存 `experiments/player-stage-phase3/motion/integration/{test,compile}.ps1` の追跡・喪失・復帰と2構成のコンパイルも成功した。

## W5 で待機 ID が1標本入った理由

[W5 の記録](wave-5-e.md)では世代内の56切り替えのうち、21→22 と33→34 に quiet-rest、59→60 に sit-tall が1標本入った。該当区間の入力は失効しておらず、待機と次の発話の開始標本で、計測した関節の角度差は記録精度で0度だった。

- [受信処理](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageAutonomousInbox.cs)は次の文の begin で古い clipId を解除する。新しい play までに描画が入れば、[StageAutonomous](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAutonomous.cs) は playSeq を0にして有効な持続姿勢の ID を表示する。同じ描画までに両方受け取れば直接次の演技を選ぶ。
- [身体](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/AutonomousBody.cs)は切替時に直前の姿勢を採って経過0で移行を始め、[顔](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousDriver.cs)も直前の合成値から始める。次の play も同様に、表示中の状態を引き継いで cueMs から再生する。待機 ID が1標本入るだけで姿勢が待機の終点まで変わることはない。
- [再現試験](../../../../../apps/player-3d/tests/host/AutonomousCatalogTests.cs)は上記3組の実データを使い、旧発話の 1,300 ms 時点から 60 Hz 相当で、begin と play の間に1描画を入れた場合と入れなかった場合を比較した。6条件で、それぞれの表示 ID、次の演技と cueMs、切替時の模擬メッシュ全22役の値が期待どおりだった。口形を固定し、独立した瞬きが発生する前の条件での結果である。実際には口形・瞬き・揺れは進み得る。W5 の IPC 到着順や当該1標本の見た目そのものは特定できない。
