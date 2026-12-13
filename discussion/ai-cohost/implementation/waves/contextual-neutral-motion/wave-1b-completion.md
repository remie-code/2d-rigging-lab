# Wave 1B　ニュートラル状態の通知と外部の仕草

[合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に基づく。共通状態と通信の両端、外部定義の読み込み・検証・配布経路を担当した。通信と資産を別々の Gnome が実装し、両方をまとめて別の Review-Sylph が確認した。[独立レビュー](../../reviews/contextual-neutral-motion/wave-1b-review.md)は第1巡で初回合格し、3A から差し戻された参照ドライバーの修正も第2巡で合格した。

## 2A　自律 Player への接続

1. 自律 Player のサーバーごとに [NeutralChannelState](../../../../../apps/runtime-player/src/main/control-channel/channel-neutral-state.ts) を一つ生成し、`RuntimePlayerControlChannelServer` の `neutral` に渡す。これで初めて対応を広告する。トラッキング側には渡さない。サーバーがない場合や `neutral.current` が `null` の場合には単独時の判断を使う。
2. 起動時に実効スロットの `userData` で [loadNeutralMotionSnapshot(userData, report)](../../../../../apps/runtime-player/src/main/control-channel/neutral-motion-assets.ts) を一度呼ぶ。モデル・マッピングが変わるたびに、`motions` のうち `speechMotionModelIssue(asset.clip, parameters, slots) === null` の候補を見直す。状態による適合と重みの積を `neutralMotionWeight(asset, context)` で求める。休止 `cooldownMs`、直前の動き、静止時間、発話モーションの優先は選択側で扱う。
3. 1A の `NeutralMotion` と `NeutralMotionAsset` を照合した。`clip`、`mode`、任意の `axes` と `stageAxes` が一致し、変換せず `startNeutral(asset, nowMs, parameters)` に渡せる。持続は `sustained`、一時は `temporary`。到達先は `target`、変位は `relative`。固定値は `clip.fixed` で扱う。`hold.ms` を使え、発話終了を待つ指定は除外する。
4. 実際に仕草を開始した時点で、選択に使ったスナップショットの `reportGesture(asset.id)` を呼ぶ。状態の更新や解除、接続の交代ですでに古くなったスナップショットからの報告は破棄される。単独時の観測は Player 側で残す。再生を見送った候補を実行として記録しない。

## 2B　場の開始から終了まで

[通信仕様と JS 例](../../../../../apps/runtime-player/src/main/control-channel/contract/channel-neutral.md)・[通信例の neutralPath](../../../../../apps/runtime-player/src/main/control-channel/contract/channel-exchange-examples.json)・[模擬相手の試験](../../../../../apps/soul/agent/src/channel/neutral-channel.test.mjs)。[共通状態](../../../../../apps/runtime-player/src/main/control-channel/neutral-context.ts) は注意対象、集中度、会話参加の三軸。ゲームに集中しながら話を聞く状態は `{attention: "game", focus: "focused", participation: "listening"}` と表す。

- 身体ありの場では既存の [connectBody](../../../../../apps/soul/agent/src/cockpit/venue/role-hooks.mjs) が [lazyChannel.connect()](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs) を呼ぶ。配信・Discord とも場が開いて接続が成立した時点で、発話を待たず初期状態を送れる。身体なしは接続しない。既存の場の開始条件を維持し、ニュートラルの成否を新たな開始条件に加えない。
- 接続済みの `sendNeutral({op:"set", generation, context}, connection)` で全軸を送る。`generation` は場の正の通番、`connection` は判定開始時点の `connectionGeneration()`。同じ場で判定が遅着した場合も、送信側が古い判定を除き、最新の会話参加を合成する。自発 OFF でも更新を続け、音声送出や発話判定は状態の応答を待たない。
- `accepted` のみ受理確認。未対応 `unsupported`、拒否 `rejected`、未接続・応答不明 `undelivered` を区別する。応答のない送信が Player に適用済みの可能性は残る。共有中の発話接続は状態の応答遅延で閉じない。再接続が必要なら場の管理側で `connect()` し、場と接続の世代を照合して現状態だけを送る。状態送信には接続開始・予約・自動再送の機能はない。
- `onNeutralGesture(listener)` で仕草 ID とその時の状態を受け取る。接続番号は両端で別々に採番される。Soul 側の接続番号と場の世代を照合して記録する。場の終了や KILL で判定を失効させ、購読を解除し、同じ接続に `{op:"clear", generation}` を送る。切断でも所有者の状態は消える。解除した世代は再利用しない。判定失敗時の保持・緩和は 2B が決める。

## 2C　制作と配布

[配布元の仕様と検証手順](../../../../../apps/runtime-player/assets/neutral-motions/README.md)に従い、1件を1ファイルにまとめる。配布元は `apps/runtime-player/assets/neutral-motions/`、配置先は実効 `userData` の直下にある `neutral-motions/`。既存の発話演技と同じ手動配置を採用した。再起動で追加・削除・重みの変更が反映される。自動補充はしない。

[姿勢](../../../../../apps/runtime-player/src/main/control-channel/fixtures/neutral-motions/settle.json)と[目配せ](../../../../../apps/runtime-player/src/main/control-channel/fixtures/neutral-motions/glance.json)は隔離試験用。姿勢の例では相方・集中・傾聴のとき 2 × 2 × 0.25 × 1.5 で重みが 1.5 になる。目配せの例は集中時の倍率を 0 とした。制作者が重み、各軸の倍率、適合条件を調整できる。重みと倍率にはそれぞれ 0〜100 万の有限値を許す。

## 検証範囲

実装担当は Player 通信 122 件、資産 31 件、既存発話統合 1 件、Soul 通信 33 件と周辺 20 件を確認。独立レビューは Player 180 件、Soul 60 件を別途実行し、すべて合格した。Player の型検査、既存の `speech-motion-assets.ts` の Node 直接読み込みも成功した。既存試験の履歴保存はサンドボックスで `EPERM` になったため、通常環境の一時プロファイルで再試験した。並行実装中の Stage 解放残差は 1A の修正後に再試験で解消を確認した。

主な再現コマンド。Player は `apps/runtime-player`、Soul はリポジトリ直下で実行する。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/control-channel/channel- src/main/control-channel/contract/ src/main/control-channel/neutral-motion-assets.test.ts src/main/control-channel/speech-motion-assets.test.ts src/main/control-channel/speech-motion-distribution.test.ts src/main/control-channel/speech-stage-y.test.ts src/main/control-channel/speech-intent-motion-integration.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

```powershell
node --test apps/soul/agent/src/channel/neutral-channel.test.mjs apps/soul/agent/src/channel/channel-client.test.mjs
node --test --test-name-pattern="createLazyChannel|channel|Channel" apps/soul/agent/scripts/cockpit.test.mjs apps/soul/agent/scripts/cockpit-stream.test.mjs apps/soul/agent/src/mind/fire-diagnostics.test.mjs
```

実運用環境・既存の配布資産は変更していない。この担当の映像はない。場の運転、実モデルでの選択と再生、初期作品の制作は Wave 2。実配線での再起動と長時間の試験は Wave 3 で確認する。

## Wave 3A で判明した参照ドライバーの互換性

第1巡の検証範囲に参照ドライバーの持続駆動試験が含まれていなかった。3A で `server.hello is missing expected supportedKinds: intent.neutral` を検出。契約の通信例に載った任意機能を [参照ドライバー](../../../../../apps/soul/reference-driver/reference-driver.mjs) が必須機能に含めていた。第2巡で契約例を読む際に `intent.neutral` だけを除外した。契約 JSON が読めない場合の既存フォールバックは変更していない。

[回帰試験](../../../../../apps/runtime-player/src/main/control-channel/reference-driver-sustained-drive.test.ts)では、対応・未対応の双方で WebSocket の駆動と再接続を検証し、従来の `intent.set`、`intent.envelope`、`intent.speech`、`intent.speechStream`、`intent.motion` を一つずつ欠く場合の拒否も確認した。実装担当の試験は3ファイル9件と Player 型検査が合格。3A が Player 164ファイルを再試験した際にも参照ドライバー9件はすべて合格した。

```powershell
# apps/runtime-player から実行
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/control-channel/reference-driver-sustained-drive.test.ts src/main/control-channel/reference-driver-speech-timeline.test.ts src/main/control-channel/reference-driver-perceptual-timeline.test.ts
```
