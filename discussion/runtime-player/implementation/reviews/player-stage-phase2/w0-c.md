# Wave 0 C　本人入力・校正と自律動作

**独立判定は合格。レビュー1回目、差し戻し0回。** [計画](../../orchestration/player-stage-phase2-plan.md)にある現行2Dの比較基準を確認した。Cの変更はテスト2ファイルのみ。[合意事項](../../../architecture/stage-phase2-decisions.md)・[入力と身体の境界](../../../architecture/stage-and-runtime-boundaries.md)・[現行の棚卸し](../../../research/runtime-player-responsibilities.md)と照合した。

Wave 2 C の移動に合わせてソースへのリンクを更新した。検証結果と実行コマンドは Wave 0 当時のもの。

## 確認した挙動

- [本人入力](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)では、iFacialMocap形式の頭の回転Yを5度で正面登録し、−10度を受け取る。時刻1016 msの同じ観測から、交換前は `first_yaw`、交換後は `second_yaw` だけに15を出す。切断で観測とライブ値が消え、再発行でも復活しない。一時的な正面校正と既定プロファイルを使用し、保存済み設定の読込は代用した。
- [自律動作](../../../../../apps/runtime-player/src/main/controllers/autonomous/autonomous-frame-heart.test.ts)は開始時からの経過時間を使う。手動時計で旧モデルの閉眼を1回出し、再開で旧タイマーの解除を確認した。次の1回は `pkg-beta` の新しい左右の目だけが開く。停止後は配信しない。
- [Channel](../../../../../apps/runtime-player/src/main/controllers/autonomous/autonomous-frame-heart-channel-overlay.test.ts)は自律側だけで使う。指示の期限は実時刻で判定し、接続が切れると `releaseAll` で自律動作へ徐々に戻る。モデル解除時は [入力の組立](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts) が周期処理を止め、`clearAll` で演技を即時破棄する。[main](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) が交換開始・読込失敗時にChannelのスロットと直接指定先を空にすることはコードで確認した。Stage経由の接続はWave 1 Aで検証する。

## 再現と結果

独立再実行は変更2ファイル33件、関連3ファイル63件とも全件成功。pnpmの起動時にサンドボックスのシンボリックリンク作成が拒否されたため、導入済みVitestを直接実行した。リポジトリ直下から次を実行した。

```powershell
git diff --check -- apps/runtime-player/src/main/role-composition/input-subsystem.test.ts apps/runtime-player/src/main/role-composition/autonomous-frame-heart.test.ts
Set-Location apps/runtime-player
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=1 --minWorkers=1 src/main/role-composition/input-subsystem.test.ts src/main/role-composition/autonomous-frame-heart.test.ts
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=1 --minWorkers=1 src/main/role-composition/autonomous-frame-heart-channel-overlay.test.ts src/main/input-session-state.test.ts src/main/control-channel/control-channel-overlay-store.test.ts
```

差分検査も成功。以下は実装担当の報告で、上記と重複する。型検査成功、関連25ファイル250件成功。音声モーション保存の1件はサンドボックスで失敗後、通常の一時領域で同じ試験を再実行して成功した。`NEUTRAL_MOTION_MODEL_JSON` 未指定のためr844長時間試験1件は未実施。UDP受信は偽ソケット、Channel接続は試験用ローカルポートを使用した。

```powershell
node apps/runtime-player/node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json
Set-Location apps/runtime-player
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=1 --minWorkers=1 src/main/role-composition/ src/main/input-session-state.test.ts src/main/input-adapters/ifacialmocap/ src/main/input-profiles/ src/main/control-channel/channel-server.test.ts src/main/control-channel/control-channel-overlay-store.test.ts src/main/control-channel/autonomous-neutral-motion.test.ts src/main/control-channel/speech-motion-distribution.test.ts src/main/live-mapping/runtime-parameter-frame.test.ts src/main/live-mapping/runtime-parameter-frame-equivalence.test.ts
```

## 残る検証

今回の交換と切断は順次実行した。[publishLatestParameterFrame](../../../../../apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers.ts) はモデルと観測を取得してから `getActiveInputProfile` を待ち、その後の割当を参照する。待機中に交換・切断すると旧観測が遅れて届く可能性がある。Wave 2 Cで待機を制御する試験を加え、古い処理からの発行を防ぐ。実機UDP、本人の配信環境・設定・実モデル、GPUは今回の検証対象外。
