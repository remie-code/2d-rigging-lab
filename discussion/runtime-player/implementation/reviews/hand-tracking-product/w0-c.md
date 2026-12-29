# W0 C　Runtime Player の接続と入力配送

[製品判断](../../../architecture/hand-tracking-product.md)・[進行計画](../../orchestration/hand-tracking-product-plan.md) に基づく静的調査。製品は 4a462436、実験は 4f3990d4。以下の契約案は W1 の協議用。

## 現状と制約

製品の相対パスは Player が `apps/runtime-player/src/main/`、Unity が `apps/player-3d/Unity/Assets/Stage/` 起点。

- **設定の単位**　Player の `profile-slots/slot-paths.ts` の `deriveRuntimePlayerSlotUserDataPath` が `slots/<slotName>` を決め、`stage/runtime-player-stage.ts` がそのパスを渡す。`role-composition/input-subsystem.ts` の `composeTrackingHostInputSubsystem` が入力を衣装交換をまたいで持つ。`controllers/tracking/input-preferences.ts` の `registerInputPreferences` は `input-preferences.json` v1 に自動受信・反転（ともに既定 ON）と UDP 設定を保存。未知キーを拒否する。
- **接続**　`stage/runtime-player-stage.ts` の `startAutoReceive` と手動 IPC は `controllers/tracking/input-bridge-handlers.ts` の `connect` に合流。`beginReceive` は設定読込中の手動開始をまとめ、`generation` で前回の受信機や遅い完了を無効化する。開始失敗も世代を進める。`watchSilence` は顔の無通信を通知する。IPC 停止は再開可能、終了用の返却関数は `closed` を立てる。この世代も顔の受信状態も共通接続の意思には使えない。
- **配送と左右**　`stage/stage-model.ts` と `stage/three-d/stage-three-d.ts` の `attach` / `interrupt` が 3D の bind / unbind を管理。UDP 到着時に `performance.now()` を取り、`controllers/tracking/three-d/three-d-tracking.ts` の `ThreeDTracking.observe` が bind 中に顔を送る。`refreshMotionMirror` は待機分を捨て、同じ校正で 100 ms 以内の顔のみ元の観測時刻で再送。Unity の `Motion/StageMotion.cs` の `Tick` が反転変更で顔・身体の水平履歴を反転する。顔が未校正、または body 未生成なら途中で戻るため、ここに手を単純に後付けすると顔待ちになる。
- **描画子の監視**　Player の `stage/three-d/runtime-child.ts` の `RuntimeChild` はループバック、トークン、セッション、連番で一子を管理。`runtime-session.ts` は ready、ping、停止応答と終了、失敗時の終了要求と強制終了を扱う。`input-delivery.ts` の `InputDelivery` は送信中 1 件と最新待機 1 件。ACK 期限超過で待機を破棄し遅延 ACK まで休止する。Unity の `Transport/StageTransport.cs` の `Dispatch` は顔 input の項目数も検証し、不正なら切断する。任意の手データを既存 input に足せない。`Input/StageInputInbox.cs` の `Read` は送信時の齢と受信後経過から鮮度を判断する（顔は 100 ms 超で stale、受信後 250 ms 超で disconnected）。

## W1 の契約案

**共通操作と停止**　Tracking Host の構成時だけ手の管理器を作る。自動開始許可または手動開始で共通の接続希望を立て、顔 UDP と手の開始を別々に進める。顔の bind エラー、無通信、再試行、校正リセットは手に伝播させない。手の開始条件は接続希望・手 ON・指定機器あり・対応 3D が bind 中の全成立。顔用 v1 と独立した同じ起動スロットの設定に手の有効値（既定 OFF）と安定した機器 ID だけを保存する案。読込異常は手を OFF にして表示し、機器番号や同名機へ代替しない。

共通操作の世代、3D の binding、手の開始試行ごとの世代を照合する。手 OFF、機器変更、unbind、2D 化で先に手世代を失効し、再試行と配送待ちを破棄、描画側に手の無効化を伝えて推定子を停止。顔は維持する。共通停止・終了では設定読込中でも最初に接続希望を取り消し、両方を並行停止する。終了は再開不能。遅い起動完了は旧子だけを終了させる。新しい子は旧子の終了確認後に限る。3D 再 bind 時には条件を再評価する。

**A ↔ C**　C は専用のローカル IPC で推定子を所有し、指定 ID、世代、開始・停止を渡す。A はカメラ、DirectML、安定化、状態通知と最新観測を担当。開始期限、死活、観測停滞、切断、終了を別々に検知。消失・占有は同じ ID に限り上限付きの間隔で再試行。推定・GPU 異常は手だけを喪失扱いとして原因を表示し CPU へ切り替えない。親切断時の子の自発終了と、停止期限後の親による強制終了・終了確認を組み合わせる。映像と骨格のプレビューは設定画面から明示要求中だけ別経路で送り、閉じたら破棄する。配信経路に流さず、映像・生 UDP・関節列の保存、外部送信、ログ出力をしない。

**A → C → B の観測**　世代、世代内の単調増加 seq、撮影時刻（単調時計、µs）、画像幅・高さ、被写体本人の左右ごとの肩・肘・手首と手 21 点を送る。未反転画像の左上原点、右が +x、下が +y、単位 px。各点の有限な座標、信頼度、検出・保持・欠測を区別し、側ごとの `held` と最後の実検出時刻を残す。指だけの欠測で腕を消さない。保持で実検出時刻を更新しない。A は撮影から送信までの経過 ms を添え、C は親での滞在分、B は受信後経過を加える。プロセス間で時計の原点を直接比較しない。IPC 移動時間の扱い、点順・信頼度範囲・鮮度閾値は W1 で合成例と実験を照合して固定する。

**C ↔ B**　ready で手対応を確認できた場合だけ専用の手メッセージと ACK を使う。非対応なら顔のみ継続。既存の外枠連番を保ち、顔と手の送信枠・ACK・鮮度を独立させる。A → C も C → B も最新優先で滞留を制限し、停止・世代切替は手の観測 ACK を待たずに通知する。旧世代、重複、時刻逆転、サイズ超過、不正点列を C で遮断し、B でも手の内容エラーを顔の切断理由にしない。外枠の認証・順序検査は維持。反転は共通 `motionMirror` を顔の到着に依存せず手へ通知し、B が一度だけ左右と水平軸に反映。変更前の配送待ちと保持履歴を新方向へ混ぜない。

B は顔なし・未校正でも既定姿勢を基に手を毎描画 tick 評価する。実験 `experiments/player-hand-tracking/avatar/live.mjs` の `liveInput` が呼ぶ `causalRig`、`retarget`、`ArmHold` は B 側で扱う。新着なし、短い保持、喪失を分け、挙手時のみ反映し、期限超過や明示停止で自然に既存姿勢へ戻す。追跡喪失と推定子の死活は別に扱う。

## 検証と残件

W0 は上記の実装と `input-bridge-handlers.test.ts`（旧受信機・無通信）、`three-d-runtime.test.ts`（監視・最新優先）、`apps/player-3d/tests/transport/TransportTests.cs`（受信・ACK）の静的照合のみ。実機起動、テスト実行、製品変更なし。設定ファイル分離・メッセージ名や構成・時刻の伝達方法は提案であり実装済みではない。

- W1 は合成時計と模擬子で顔のみ、手のみ、片側 ACK 遅延、片側停滞、順序逆転、保持期限、手の不正値、反転中の旧観測、旧 runtime、指なしモデルを検証。反対側と制御が進み、保持が新規検出にならないことを確認する。
- W3 以降は自動開始と手動開始の競合、設定読込・起動・再試行中の停止、同一機器の抜き差し・占有解除、3D 交換・2D 往復、異常終了、スロット再起動、自律同時起動で二重取得・孤児・意図しない復帰がないことを確認。顔と配信の継続、プレビュー非混入、非表示時の Spout2 継続を別々に確認する。

## 独立レビュー（1 回目、全 1 回）

**判定　W0 C 合格。** 製品 4a462436 のスロット経路、入力世代、反転再送、3D の bind と子の死活・ACK を静的に照合した。特に `StageTransport.Dispatch` の項目数検査と `StageMotion.Tick` の未校正時の早期終了から、手の専用配送と顔なしでの毎描画評価の両方が必要。実験 4f3990d4 の `liveInput` でも顔と腕の処理分岐を確認した。

既存試験の旧受信機、無通信、遅延 ACK、最新入力の検査を読んだ。W0 C は調査と提案のみで実行試験は対象外。設定ファイル分離と経過時間の加算は妥当な提案。W1 では IPC 滞留で古い観測が新鮮に見えないことと、停止・再開をまたぐ旧 ACK が新しい手の送信枠や顔を止めないことも模擬子で確認する。
