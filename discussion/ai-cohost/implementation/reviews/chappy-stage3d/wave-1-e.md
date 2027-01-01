# W1 E　旧2DとRemie入力の独立レビュー

## 再審査1回目　合格

[追跡試験の修正](../../../../../apps/runtime-player/src/main/chappy-stage3d-tracking-compatibility.test.ts#L115)で解除直前に `mockClear()` を実行し、直後に破棄が1回だけ呼ばれたことを確認する。受信開始時の呼出しは判定に混ざらない。修正後の9ファイル137件と型検査を独立に再実行し、すべて成功した。W1 E の要修正は残っていない。

## 初回　要修正1件

[Eの記録](../../waves/chappy-stage3d/wave-1-e.md)を[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)、W0 A〜D、Playerの実装と照合した。

- [追跡試験](../../../../../apps/runtime-player/src/main/chappy-stage3d-tracking-compatibility.test.ts)の初回 `release()` 後に、顔の保留破棄を累積呼出しの有無だけで判定している。すでに `startAutoReceive()` が [受信開始](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.ts#L156) → [入力リセット](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts#L197) → `ThreeDTracking.reset()` で同じ送信先の `discardPendingInput()` を呼ぶ。解除時の破棄が欠けても通るため、解除直前からの増分を確認すること。現行の製品コードには解除時の破棄がある。
- [旧2D試験](../../../../../apps/runtime-player/src/main/chappy-stage3d-catalog-compatibility.test.ts)の期待値を配布15ファイルから独立に集計。全対応は44 ID・52クリップ・63組、驚き欠落は29 ID・42組、苦笑欠落は38 ID・51組。396通りの候補と要求の照合、追跡側の顔・手の送達、旧カメラ通知の破棄、自律側の受信機・カメラ未取得は妥当。
- 独立再試験は新規2件のみと、履歴保存を含む記録の9ファイル137件で成功。隔離環境では pnpm がリンクを作れず通常環境で実行した。Player の `tsc --noEmit -p tsconfig.json` も成功。

裁量として後続で検出済みの手指座標も加えたい。今回の模擬手入力は未検出フレームの転送確認まで。実プロファイル、WS接続後の版更新、自律3Dの実駆動、Unityの描画、実機の顔・手、音声、OBSは未確認。
