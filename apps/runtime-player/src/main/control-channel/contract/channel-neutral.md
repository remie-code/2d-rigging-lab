# 無言時にも使えるニュートラル状態

通信例は [neutralPath](channel-exchange-examples.json)、値域は [intent.neutral](channel-intent-neutral-payload-schema.json)、仕草の通知は [neutralGesture](channel-envelope-schema.json) を参照。プロトコル版は 1。発話、表情、口の時間割、発話モーションの要求は従来どおり独立して扱う。

## 自律 Player

サーバーごとに `new NeutralChannelState()` を作り、`RuntimePlayerControlChannelServer` の `neutral` オプションに渡す。この場合だけ `server.hello.payload.supportedKinds` に `intent.neutral` が加わる。未設定なら要求には `unknownKind` を返す。トラッキングには渡さない。

`neutral.current` は未受信・解除・切断後には `null`。単独起動の動きは Player が選ぶ。受信時には `{ connectionGeneration, generation, context, reportGesture }` を読む。状態は次の更新や解除、切断まで持続する。スロット書き込みや発話区間の開始、特定の仕草の要求は発生しない。

仕草の再生を実際に開始したとき、選択時のスナップショットで `reportGesture(gestureId)` を呼ぶ。置き換えられたスナップショットや不正な ID は `false`。有効ならその状態を送った接続だけに `neutral.gesture` を送る。戻り値は送信を試みたことを表し、相手側でのログ保存は保証しない。単独時に必要な観測は Player 内で行う。

## Soul

`connectChannel` と `createLazyChannel` が `sendNeutral` と `onNeutralGesture` を提供する。次の例は接続済みの lazy channel を使う。

```js
const connection = channel.connectionGeneration();
const generation = 7;
const unsubscribe = channel.onNeutralGesture((event) => {
  if (event.generation === generation && event.connectionGeneration === connection) {
    recordGesture(event.gestureId, event.context);
  }
});
const context = { attention: "game", focus: "focused", participation: "listening" };
void channel.sendNeutral({ op: "set", generation, context }, connection).then(recordDelivery);
// 場の終了時
unsubscribe();
void channel.sendNeutral({ op: "clear", generation }, connection).then(recordDelivery);
```

各更新は必ず三軸をまとめて送る。注意対象の `none`、集中度の `normal`、会話参加の `neither` も有効な指定。状態全体の解除には `clear` を使う。場の世代 `generation` は正の安全な整数で、同一接続で場を変えるたびに増やす。解除は同じ世代で繰り返せる。解除した世代の再設定、古い場からの操作は `invalidPayload` で拒否する。同一世代内では WebSocket の順序で更新するため、判定の遅着は送信元で破棄する。

新しい接続が最初の有効な状態要求を送ると所有権が移る。接続を開くだけでは移らない。古い接続は、新しい所有者の切断後も所有権を取り戻せない。接続番号 `connectionGeneration` は両端のローカルな通番で、相互に一致する前提はない。lazy channel の第2引数には判定開始時の接続番号を渡せる。異なる接続への遅着を防ぐ。再接続後は最新の場と状態を確認し、その時点の状態を明示的に送り直す。

結果は `{ result, connectionGeneration, code? }`。音声の送出は応答を待たない。

| result | 意味 |
| --- | --- |
| accepted | 対応する受理応答を受信。仕草の発生は別に観測する |
| unsupported | 対応の広告がない、または unknownKind |
| rejected | 適用拒否。code に拒否理由が入る |
| undelivered | 未接続、接続交代、送信失敗、応答不明など。タイムアウトでは受理の有無を断定できない |

lazy channel は状態通知で接続を開始せず、接続待ちのキューや自動再送を持たない。状態応答の遅延や拒否で共有中の発話接続を閉じない。場の終了や KILL 等に伴う解除と、その後の活動再開時の新しい世代の割り当ては場の管理側で行う。
