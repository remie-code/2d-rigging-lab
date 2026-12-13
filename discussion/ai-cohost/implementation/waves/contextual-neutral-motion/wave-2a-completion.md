# Wave 2A　自律 Player の姿勢と仕草

[合意](../../../architecture/contextual-neutral-motion.md)・[試作](../../../experiments/neutral-continuity.md)・[計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に沿い、[1A の再生](wave-1a-completion.md)と[1B の通信・外部定義](wave-1b-completion.md)を自律 Player につないだ。Control Channel を開く前から、モデルに適合した外部定義があれば単独で過ごす。場の状態が届けば姿勢や仕草の選び方が変わる。

[独立レビュー](../../reviews/contextual-neutral-motion/wave-2a-review.md)は第1巡で合格した。独立試験は25ファイル343件と Player の型検査が合格した。

## 運転と観測

[起動処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)は自律用の [OverlayStore](../../../../../apps/runtime-player/src/main/control-channel/control-channel-overlay-store.ts) がある場合だけ、実効スロットの `userData/neutral-motions/` を一度読み、サーバーと自律動作に同じ `NeutralChannelState` を渡す。トラッキング側はこの経路を使わない。外部定義が空なら、既存の生理動作や Channel からの演技だけが動く。

[自律入力](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)は、モデルを読み込むたびに現在のパラメータとスロットで適合を確認する。口パク割り当ての検査に加え、[再生側](../../../../../apps/runtime-player/src/main/control-channel/speech-motion-playback.ts)が[口として除外](../../../../../apps/runtime-player/src/main/control-channel/motion-transition.ts)する軸だけの定義も候補から外す。モデルを替えると以前の再生層・履歴・抽選の記憶を捨てる。

毎フレーム、Stage とモデルをサンプルする前に、同じ絶対時刻で一度だけ[自律選択](../../../../../apps/runtime-player/src/main/control-channel/autonomous-neutral-motion.ts)を行う。発話演技と仕草が同じ [SpeechMotionState](../../../../../apps/runtime-player/src/main/control-channel/speech-motion-state.ts) を使う。受理した `play` が割り込み、発話演技とその保持が終わるまで次の仕草は始めない。`begin` だけの場合や古い `play` では割り込まない。

持続姿勢を移すときは、旧姿勢の `releaseNeutral(now)` と新姿勢の `startNeutral` を同時刻に行う。新姿勢の軸は現在の表示位置から始まり、省略した旧姿勢の軸は400 msで解放される。一時動作は下の姿勢を残したまま上に重ねる。

実際に始めた動作だけ、選択時のスナップショットの `reportGesture(id)` で通知する。[Player 診断](../../../../../apps/runtime-player/src/main/control-channel/fire-diagnostics.ts)では `userData/ai-cohost-fire-diagnostics/runtime-player/control-channel.jsonl` の `neutral.gesture` に `gestureId`、`mode`、`neutralContext` を記録する。場の状態があれば `connectionGeneration` と `generation` も残す。未接続・解除後も単独の記録が残る。読み込みとモデル適合の診断は `neutral_motion.assets`。ログは起動ごとに作り直すので再起動試験では各回の終了時に退避する。

## タイミングの初期値

各モードの候補を `neutralMotionWeight` の相対比で選ぶ。条件外と重み0は除外する。重みの総量で仕草の頻度は変わらない。以下は 3B の連続映像を見て判断するための初期値。

| きっかけ | 動作 |
|---|---|
| 初回、接続・場の交代、解除、切断 | 0.45〜1.2秒待って持続姿勢を選ぶ。前の場の姿勢は400 msで解放する。同じモデルでは場をまたいで各動作の休止を守る。単独は `none / normal / neither`。 |
| 注意または集中の変化 | 0.45〜1.2秒後を目安に姿勢を見直す。進行中の仕草や発話演技を待つ。 |
| 会話参加だけの変化 | 姿勢が未選択または不適合なら、次の見直しを4〜8秒以内に早める。話者交代による即時の振り向きを避ける。 |
| 発話演技の終了 | 余韻の最初のフレームから持続姿勢を再検討する。途中で止められた姿勢は休止が明ければ再選択できる。落ち着いている姿勢を再び引いたときは静止する。 |
| 平常時 | 持続姿勢は45〜90秒間隔で見直す。一時動作は動作・保持後8〜16秒ごとに65%の確率で抽選する。集中時は両方の間隔を1.7倍にする。 |
| 個別の休止 | 開始時から `cooldownMs` を守る。一時動作は同じ ID に少なくとも30秒の間隔を空け、代替候補があれば前回の一時動作を外す。 |

## 3A・3B の再現方法

[実配線試験の compose](../../../../../apps/runtime-player/src/main/role-composition/autonomous-neutral-integration.test.ts) を参照する。隔離プロファイルの `loadNeutralMotionSnapshot` の結果とサーバーに渡す `channel` を同じ組で使う。

1. `composeStaticInputSubsystem` の `createAutonomousFrameHeart` 依存を差し替え、受け取った引数に `now`、`setIntervalFn`、`clearIntervalFn` を追加して製品の `createAutonomousFrameHeart` を呼ぶ。手動で呼べるようにコールバックを保存し、サーバーの `nowMs` もこの時計に合わせる。
2. モデルのロード前に一度、`subsystem.getControlChannelOverlayStore()!.configureNeutralMotion({ snapshot, channel, random, diagnosticSink })` を呼ぶ。再現用の `random` は0以上1未満の系列を返す関数。生理動作の再現にはモデルの識別子・リビジョンと `loadedAtIso` もそろえる。
3. `await subsystem.setRuntimeExportPayload(payload)` で開始し、時刻を進めながら保存したコールバックを呼ぶ。`liveParameters.publishFrame` の `parameterValues` と `subsystem.getStageMotionDrive()` を同じ時刻で利用する。選択は自律入力が行うため、試験側で別に進める必要はない。

### 3B で見たい点

同じ seed で生理動作だけの場合と視線 Y の目標を足した試験姿勢を40 fpsで60秒間比較した。30秒で視線設定を変更し、口開度も Channel から送った。2秒以降、目を開けている間は視線 Y が0.4に留まり、閉眼時には0になった。左右の瞬き、未指定の顔上下、Stage の横入力は生理動作だけの場合と一致し、口開度も0.65を保った。顔左右の振幅は元の13%、胴左右は46%だった。

持続姿勢で両方の視線軸を指定すると、その間は生理的な視線移動が直接見えない。集中して黙読する場面や相方の長話で、凝視が続かないかを実モデルで確認する。生理生成器の独立した動作は瞬き・視線・頭・姿勢で、別に視線と瞬きの連動がある。呼吸専用の生成器はなく、胴の重心移動と制作した息抜きの動きは分けて観察する。

## 試験

実装担当が新規18件を含む25ファイル339件を確認した後、1A が演技終端の補正と試験を追加した。独立レビュー時の同じ対象は343件。更新後に実装担当とレビュー担当がそれぞれ自律選択15件・実配線3件・演技連続性19件を再実行し、計37件とも合格した。両担当が Player 型検査と `speech-motion-assets.ts` の Node 直接読み込みを確認した。既存の履歴保存でサンドボックス内の `EPERM` が出たため、該当3ファイル27件は通常環境の一時プロファイルで確認した。

[自律選択試験](../../../../../apps/runtime-player/src/main/control-channel/autonomous-neutral-motion.test.ts)と[実配線試験](../../../../../apps/runtime-player/src/main/role-composition/autonomous-neutral-integration.test.ts)は 1B の試験用姿勢と目配せを使い、2C の配布作品から独立して実行できる。実配線試験は一時プロファイル、模擬モデル、ループバックの WebSocket と実際のフレーム処理・診断ログを使う。以下は `apps/runtime-player` から実行する。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/role-composition/ src/main/control-channel/autonomous-neutral-motion.test.ts src/main/control-channel/channel- src/main/control-channel/contract/ src/main/control-channel/contextual-motion.test.ts src/main/control-channel/control-channel-overlay-store.test.ts src/main/control-channel/fire-diagnostics.test.ts src/main/control-channel/neutral-motion-assets.test.ts src/main/control-channel/speech-stage-y.test.ts src/main/control-channel/speech-timeline-state.test.ts
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/control-channel/speech-intent-motion-integration.test.ts src/main/control-channel/speech-motion-assets.test.ts src/main/control-channel/speech-motion-distribution.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

2A の映像はない。実モデルでの連続映像、配布・再起動、全52本と場をまたいだ長時間の統合確認は Wave 3。実配信と VC は本人確認時に行う。実運用のプロファイル、モデル本体、既存の `debug.log` は変更していない。
