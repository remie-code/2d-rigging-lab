# Wave 4　iFacialMocap の直接受信

`new LiveInput(port, loopbackOnly)` で IPv4 の UDP ポートを排他使用する。接続要求や応答は送らない。`true` なら 127.0.0.1 限定、`false` は全インターフェースの送信者を受け入れるため、信頼できるネットワークで使う。起動失敗時には解放して例外を返す。停止時は `Dispose()` で受信スレッドの終了を待ち、再開時は作り直す。

- `TryRead(out MotionSample sample)` で古い順に取得する。空なら即座に false。時刻は受信開始から各データグラムを読み取った時点までの単調時計による秒数。描画が止まったときの遅れを抑えるため、直近 8 件だけを残す。継続不能な通信エラーは次の読み取りで `SocketException` となる。
- [本人の記録と同じ形式](../../MOTION.md) を対象に、1 件あたり 4,096 バイトまでの空白なし ASCII、頭 6 軸、左右の目各 3 軸、`trackingStatus` と表情値を読む。表情値は 0〜100 から 0〜1 に換算する。重複や形式不正は破棄して `InvalidCount` を増やす。追跡無効は `tracked=false` で渡す。途絶の判断と姿勢の復帰は呼び出し側で行う。

Wave 2 の `local/motion/input.csv` がある状態で、リポジトリルートから次を実行する。

~~~powershell
pwsh -NoProfile -File experiments/player-3d-runtime/Assets/RuntimeInput/test-input.ps1
~~~

本人の 7 区間 5,699 件を読み取り専用で比較する。テスト時のみ Unity のベクトルを System.Numerics で代用する。通信試験は合成データを 127.0.0.1 の 51849 番から 51848 番へ送る。両ポートは固定で、競合時は中断する。実機、Unity、配信用ポートは使わない。
