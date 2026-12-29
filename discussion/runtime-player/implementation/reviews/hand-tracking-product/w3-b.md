# W3 B　Stage3D の手入力と顔の独立性

ループ 2 / 2　**合格**（Stage3D の受信・描画への接続・通常版と隔離版ビルド）

## 設計適合

[製品判断](../../../architecture/hand-tracking-product.md)・[統合計画](../../orchestration/hand-tracking-product-plan.md)・[観測 v1](../../../architecture/hand-observation-v1.md) と送受信の実装を照合した。

- [StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) は初回描画後の ready で supportsHandTracking と supportsMotionMirror を通知する。非表示でも顔と手を別々に読み、両方を StageMotion.Tick に渡す。手だけの停止は姿勢を通常に戻し、描画や出力の停止を要求しない。
- [StageTransport・StageWire](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/) は [Runtime Player](../../../../../apps/runtime-player/src/main/stage/three-d/) の runtime-session.ts、hand-transport.ts、hand-delivery.ts と一致する。handInput の observation と motionMirror、handAck の replyTo と ack 内の generation・seq を区別する。handStop は generation のみを受け、返信しない。遅延・旧世代の有効な入力にも ACK を返し、姿勢側で失効・棄却する。
- [StageHandInbox](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageHandInbox.cs) は [撮影側](../../../../../apps/hand-tracking-native/live.cpp) と同じ Windows QPC の絶対 µs で転送待ちを含む経過を算出する。申告された経過との大きい方に受信後の時間を加え、120 ms 超で失効する。未来時刻や意味的に不正な手のペイロードは顔の受信を中断せず、手の ACK も返さない。JSON 破損・不正なセッション・共通連番違反は従来どおり通信全体の異常として扱う。

## 試験適合と結果

- 初回レビューで既存のホスト試験用の代替型が新しい Tick 呼び出しに未対応と指摘した。[ホスト試験](../../../../../apps/player-3d/tests/host/) の引数と能力通知の検査、非表示時も描画が進むことを確認した。試験用の出力先は外部 B を指定できる。
- [通信試験](../../../../../apps/player-3d/tests/transport/) の最終版を外部 B の Mono 実行ファイルで独立再実行した。新規・保持点の座標、信頼度、時刻、顔と手の ACK、分割受信中の失効、手の不正入力後の顔継続、停止・再開、反転、逆順、新セッションを確認した。既存の拒否33件を含め合格。形式の拒否151件、Exporter・観測等54件も再実行し合格した。
- [ビルドと通常版の合成通信検査](../../../../../experiments/hand-tracking-rig/) を確認した。通常版と隔離版の各プロジェクトでホスト・通信・入力・身体の主要8ファイルの SHA-256 が作業ツリーと一致し、両ビルドの正常終了を確認した。通常版の test-stage.ps1 は指付き複製と合成観測8組を使用し、ACK、手停止後の描画スレッドからの pong、停止応答、正常終了まで合格した。独立レビューでは Unity を再起動していない。

## 裁量・残件

手の ACK が来ない場合の再開は親側が担当する。通常版の合成通信は Spout 送信なし。隔離版での Spout 検証は D、実機と設定画面での本人確認は別途必要。W3 B の修正要求はない。
