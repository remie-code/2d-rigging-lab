# Wave 2 C　本人入力・演技と2D変換の分離

**Wave 2 C は独立レビュー2回目で合格。差し戻し1回。** [計画](../../orchestration/player-stage-phase2-plan.md)、[合意事項](../../../architecture/stage-phase2-decisions.md)、[入力と身体の境界](../../../architecture/stage-and-runtime-boundaries.md)、[Wave 0 C](w0-c.md)、[Wave 1 A](w1-a.md) と照合した。

## 2回目の確認結果

- [モデル解除](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/control-channel-overlay-store.ts#L362)で演技の実効値・基準値・時刻が初期化される。1回目と同じ `node --input-type=module -` の再現試験で、旧実効値あり・旧基準値のみ・新品の3条件すべてで `setEnvelope` は−0.0029、`setOverlay` は−0.4に一致した。クライアント切断時の緩やかな復帰処理は変更されていない。
- [追加の5件](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/control-channel-overlay-store.test.ts#L156)は初回の発話も含め、モデル交換前の履歴を持ち越さないことを確認する。ニュートラル動作の設定に依存せず、初回接続では待機中の指示を保持し、直接再接続では破棄する判断は妥当。
- `git diff --unified=0 -- discussion/ai-cohost/experiments/` で変更は8ファイル13箇所の参照先だけと確認した。`git ls-files` と `node -` で追跡中の実行コード1,955ファイルからPlayerのmain・stage・runtimesへの相対参照を再検査し、未解決は0件。変更先の公開名も確認した。`git diff --check -- discussion/ai-cohost/experiments` は成功。実験の起動・描画は未検証。
- 独立再実行は次の10ファイル190件すべて成功。実装担当の型検査成功と8ファイル172件成功は報告値で、件数は重複する。今回の指摘に残件はない。実機・実モデル・配信環境の検証は含めない。

```powershell
Set-Location apps/runtime-player
$env:NEUTRAL_MOTION_MODEL_JSON=$null
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/controllers/autonomous/control-channel/control-channel-overlay-store.test.ts src/main/controllers/autonomous/control-channel/autonomous-neutral-motion.test.ts src/main/controllers/autonomous/control-channel/speech-stage-y.test.ts src/main/controllers/autonomous/control-channel/speech-timeline-state.test.ts src/main/controllers/autonomous/autonomous-neutral-integration.test.ts src/main/controllers/autonomous/autonomous-frame-heart-channel-overlay.test.ts src/main/role-composition/input-subsystem.test.ts src/main/stage/stage-model.test.ts src/main/controllers/autonomous/control-channel/channel-request-dispatch.test.ts src/main/controllers/autonomous/autonomous-controller.test.ts
```

## 1回目の判定と修正条件（要修正、2回目に解消）

1. **モデル交換直後の演技に旧モデルの値が混ざる。** [Channelの状態](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/control-channel-overlay-store.ts#L359) の `clearAll()` が最後の実効値・基準値・時刻を保持する。[Stageの接続](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)で新モデルへの書込を許可してから最初の周期処理までに [Channel](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/channel-server.ts#L375) が指示を受けると、旧履歴から動き始める。モデル解除時にこの3つを初期化し、指示2種類で新規ストアと一致することを試験する。クライアント切断時の `releaseAll()` は従来の緩やかな復帰を保つ。
2. **[演技実験](../../../../ai-cohost/experiments/)の7本でChannelのimport先が消失。** `game-curiosity-astra-62/render.mjs` の14行、`motion-library-astra-62/verify.mjs` の6行、`speech-motion-brief-relief-variants-v1/render.test.ts` の7行、`speech-motion-{shared-laughter-partner-v1,shared-laughter-v1,shared-laughter-v2,startled-recoil-v1}/render.mjs` の各10行を `main/controllers/autonomous/control-channel/` に合わせる。同時に、上記 `render.test.ts` の12〜14行と `speech-motion-received-v1/render.mjs` の6〜8行に残る旧描画参照を `runtimes/two-d/renderer/` に合わせる。描画6行は担当間で調整済み。

## 1回目の確認結果

- [役割別の組立](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)から [本人の観測](../../../../../apps/runtime-player/src/main/controllers/tracking/tracking-drive.ts)を追った。頭の位置・回転、校正プロファイル、一時正面が [2D変換](../../../../../apps/runtime-player/src/main/models/two-d/mapping/runtime-parameter-frame.ts)まで保持される。[発行処理](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.ts)は取得後に要求順・観測・モデルを照合する。[交換・切断等の8件](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)で旧発行と後続値の消去を防ぎ、[割当読込の2件](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.test.ts)で交換・解除後の復活を防ぐ。
- [自律動作](../../../../../apps/runtime-player/src/main/controllers/autonomous/autonomous-controller.ts)はモデルなしで生理動作と演技を合成し、[2Dへの接続](../../../../../apps/runtime-player/src/main/models/two-d/mapping/autonomous-frame-heart.ts)が割当と発話の直接指定を適用する。従来の直接指定、共通の信号種別、[契約JSON](../../../../../apps/runtime-player/src/main/control-channel/contract/)の配置と既存の[割当保存](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/)・校正保存の識別を保った点は妥当。録画・性能検証の対象差分は参照パスのみ。
- `apps/runtime-player` で `node --input-type=module -` から実ストアを読み、スロット `head-horizontal` で時刻1000の基準0.5・実効0.9を `snapshot` に与え、`clearAll()` → `bindNeutralMotionModel([], [])` → 時刻1010に `setEnvelope`（ピーク−0.4、立上り200 ms、維持500 ms、減衰0）→ 時刻1020に基準0で採取。新品は−0.0029、交換後は0.890575、旧基準だけでも0.493475。代わりに `setOverlay`（−0.4、期限1800）を送ると新品は−0.4、交換後は0.7648だった。
- リポジトリ直下で `git ls-files` と `node -` により実行コードの相対参照先を静的に確認し、上記13箇所を検出。対象の `git diff --check` は改行警告のみ。`node scripts/check-soul-zone-boundary.mjs` は1,888ファイル、`node scripts/check-soul-zone-boundary-fixtures.mjs` は5件成功。
- 独立再実行は次の49ファイル429件が全件成功。合成入力とテスト用の保存先・接続を使用。実機UDP、実設定、実モデル、録画・性能ツールの実行、GPU、実運用は対象外。実装担当の型検査と広域試験768件成功・実モデル2件スキップは報告値。

```powershell
Set-Location apps/runtime-player
$env:NEUTRAL_MOTION_MODEL_JSON=$null
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/controllers/tracking/ src/main/role-composition/ src/main/models/two-d/mapping/ src/main/controllers/autonomous/autonomous- src/main/controllers/autonomous/control-channel/control-channel-overlay-store.test.ts src/main/controllers/autonomous/control-channel/channel-intent-validation.test.ts src/main/controllers/autonomous/control-channel/semantic-slot-normalized-range.test.ts src/main/control-channel/contract/ src/main/stage/ src/main/stage-motion/ src/runtime-player-boundary.test.ts
```
