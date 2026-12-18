# Wave 3 C・D　本人入力と自律動作から交換後の2D描画まで

**独立レビュー1回目で合格。差し戻しなし。** [計画](../../orchestration/player-stage-phase2-plan.md)と [Wave 1 A](w1-a.md)・[Wave 2 C](w2-c.md)・[Wave 2 D](w2-d.md) に照らし、入力元を維持しながらモデルごとに割当と描画状態を切り替えられることを確認した。今回のC・Dの追加は[結合試験2件](../../../../../apps/runtime-player/src/controller-two-d-integration.test.ts)。

## 判定の根拠

- 本人側では、一時正面からの差15度が交換後のパラメータに割り当てられ、合成した三角形の不透明度が1から0.5に変わった。別パッケージと同一モデルの旧読込時刻のフレームは [StageOutput](../../../../../apps/runtime-player/src/main/stage/stage-output.ts) と [2D描画器](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts) がそれぞれ拒否した。交換と切断で予約描画が解除され、切断時は初期姿勢に戻った。
- 自律側では同じローカルWebSocketで、口の開き0.75を反映後、モデル不在時の指示が `slotNotWritable` で拒否された。新モデルの初回描画に旧指示は残らず、新しい指示0.5が反映された。切断100 ms後は復帰途中、400 ms後は初期値だった。[演技の状態管理](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/control-channel-overlay-store.ts)で、交換時の履歴消去と切断時の緩やかな復帰を区別している。
- 結合試験ではモデル着脱とChannelの宛先を試験側で制御する。[StageModel](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) と [StageChannel](../../../../../apps/runtime-player/src/main/stage/stage-channel.ts) の接続を照合し、[mainの既存試験](../../../../../apps/runtime-player/src/main/runtime-player-main.test.ts)で読込中・失敗後のスロットと直接書込先の解除、失効したモデルの通知抑止を別途確認した。

## 独立再実行

型検査成功。Vitestは37ファイル350件すべて成功。実装担当の報告は35ファイル275件成功で、独立再実行はmainと演技の状態管理も含む。両者の件数は重複する。

```powershell
Set-Location apps/runtime-player
$env:NEUTRAL_MOTION_MODEL_JSON=$null
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/controller-two-d-integration.test.ts src/main/role-composition/input-subsystem.test.ts src/main/controllers/autonomous/autonomous-neutral-integration.test.ts src/main/controllers/autonomous/control-channel/channel-server.test.ts src/main/models/two-d/mapping/ src/main/stage/ src/runtimes/two-d/ src/runtime-player-boundary.test.ts src/main/controllers/autonomous/control-channel/control-channel-overlay-store.test.ts src/main/runtime-player-main.test.ts
```

本人入力は受信状態へ直接投入し、自律動作の時刻と描画予約を試験側で進めた。実際の2D評価器を通し、WebGLに渡す直前のシーンまでを確認した。実UDP、実モデル、実設定、GPUの画素・性能、本人の配信環境と外部受信は未検証。
