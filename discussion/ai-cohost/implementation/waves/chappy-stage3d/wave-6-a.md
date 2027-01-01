# W6 A　身体を切り替える間の発話と自律3Dの復帰

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W0の契約](wave-0-a.md)に沿って、[W2の親入力](wave-2-a.md)と[W4の待機・視線](wave-4-a.md)を更新した。以下のコードは `apps/runtime-player/src/main/` 起点。

## 発話と身体の寿命

- `controllers/autonomous/control-channel/control-channel-overlay-store.ts` の `clearBody()` はモデル固有の曲線、演技、姿勢、仕草、視線合成、前フレームの値を消す。発話の開始時刻、受信済みの母音列と開いたストリームは Stage に残す。交換中にタイマーが動かなくても、次の標本は現在時刻で求め、データ切れによる従来の自動終了も適用する。
- `stage/stage-channel.ts` と `controllers/autonomous/control-channel/` の `channel-body.ts`、`channel-server.ts` で、表示中の身体を離れてから次の身体が使えるまでを交換中として扱う。読み込みに失敗して空の状態が続いても、再試行で同じ発話を使える。明示停止と終了は `setChannelModel(null, "stop")` で発話も破棄する。
- `channel-request-dispatch.ts` と `channel-intent-validation.ts` は交換中も同じ接続の `intent.speech`、`intent.speechStream`、中断用の `intent.set`（mouth-open = 0）を受け付ける。初回未選択時と明示停止後は新規発話・追記を拒否する。場の文脈を保ち、身体の交換開始と完了ごとに版と候補全量を通知する。空の間は演技候補を空にし、視線を広告しない。旧版の演技や視線は再適用しない。
- 発話の所有接続は身体を越えて維持する。別接続からの旧発話、遅れた追記・終了・口操作、旧接続の切断で新しい発話を消さない。所有接続が切れたときはストリームを閉じ、口形を解放する。発話 ID は引き続き `utteranceId` を使う。

### 親の試験

`channel-body.integration.test.ts` で実ループバック WebSocket と制御した時計を使い、2D→空→3D→空→2D の母音と開度を交換しない基準と照合した。再試行中の新しい発話と中断、空のままの明示停止、受信断の自動終了、所有者切断、同じ発話 ID を使う旧接続の遅着、旧版の失効、全量通知を確認した。Unity の入力先は模擬した。

`apps/runtime-player/` で実2Dモデルを指定し、30ファイル478件と型検査が成功。履歴の保存にハードリンクを使うため通常環境で実行した。

```powershell
$env:NEUTRAL_MOTION_MODEL_JSON='C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts channel-body.integration.test.ts stage-channel.test.ts channel-request-dispatch.test.ts channel-server.test.ts channel-server-events.test.ts channel-intent-validation.test.ts control-channel-overlay-store.test.ts speech-sentence-motion-integration.test.ts speech-motion-distribution.test.ts speech-motion-assets.test.ts channel-neutral.test.ts speech-timeline-state.test.ts chappy-stage3d-catalog-compatibility.test.ts body-motion-catalog.test.ts neutral-motion-library.test.ts autonomous-three-d.test.ts stage3d-speech-distribution.integration.test.ts channel-protocol-contract.test.ts channel-gaze-state.test.ts stage3d-neutral-replay.test.ts autonomous-neutral-motion.test.ts contextual-motion.test.ts input-subsystem.test.ts stage-three-d.integration.test.ts runtime-player-main.test.ts stage3d-neutral.test.ts stage-model.test.ts autonomous-frame-heart.test.ts screen-gaze.test.ts chappy-stage3d-tracking-compatibility.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

## 選択、通信断と出力

- `runtime-export-loader/runtime-export-load-workflow.ts`、`role-composition/input-subsystem.ts`、`stage/stage-model.ts` で交換・明示停止・終了を区別する。現在選択中の自律3Dだけが通信異常時に旧入力とタイマーを破棄し、子の停止を確認してから1回だけ自動再起動する。再度失敗した場合は既存の手動再試行を使う。追跡側の従来の動作を維持する。
- `role-composition/input-subsystem.test.ts`、`stage/stage-model.test.ts`、`stage/selection/stage-three-d.integration.test.ts` で、Spout2の送信名・寸法・有効状態と未保存の構図、通信断と再断、旧入力とタイマーの失効、旧子の停止を確認できない場合の使用権保持を確認した。復帰中の手動選択・明示削除・終了も含む。

独立審査で、自動復帰中にモデルの削除を求め、停止前の保存が失敗すると、入力が止まったまま表示中に見える問題を再現した。復帰を取り消した場合に限り、停止失敗時に元の通信断の処理を引き継ぎ、起動途中の子を停止し、手動再試行できる状態に戻す。終了を確認できない間は使用権を保持する。通常の表示中に保存を拒否した場合は表示と入力を維持する。`stage-three-d.integration.test.ts` に終了確認の成否を分けた2件を追加し、保存先の修復後に同じモデルを再試行できることも確認した。

入力担当の修正後の試験は `apps/runtime-player/` で11ファイル211件と型検査が成功。上記と一部重複する。Unity・Spout2・時刻は模擬した。実機の検証は E が担当する。実際の OBS 受信や配信・VC はこの試験の対象外。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts stage-three-d.integration.test.ts stage-model.test.ts input-subsystem.test.ts runtime-export-bridge-handlers.test.ts stage-character.integration.test.ts stage-channel.test.ts output-manager.test.ts output-runtime.test.ts stage-output.test.ts channel-body.integration.test.ts autonomous-three-d.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```
