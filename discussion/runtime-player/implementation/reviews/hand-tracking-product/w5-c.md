# W5 C　配布版の起動と梱包

[運用手順](../../../../../apps/runtime-player/HAND-TRACKING.md)・[計画](../../orchestration/hand-tracking-product-plan.md)・[W3 の統合試験](w3-c.md)

## 独立レビュー第 1 回　合格

- 配布版は `src/main/stage/runtime-player-stage.ts` からスロットに切り替える前の共通 userData を渡し、`src/main/controllers/tracking/hand-native.ts` で `hand-tracking/end2end.onnx` を解決する。開発用の実行ファイル・重みの環境変数を無視する。カメラの設定は引き続きスロットごとに保存する。
- 手の推定を開始する前に重みの有無を確認する。未配置なら推定子を起動せず、hand-run が設定画面に配置先と手だけの再開方法を示す。配置後は手のオフ・オンで再確認する。顔は継続する。重みの内容照合は推定子が行う。
- `package.json` と `scripts/check-stage3d-resources.mjs`、`scripts/check-hand-resources.mjs` を確認。梱包時だけ HAND_TRACKING_RELEASE_DIR から推定子 1 点、DLL 3 点、ライセンス等 6 点を取り込む。依存物と告知文は A のハッシュ一覧を参照し、推定子は x64 PE と対応コマンド等を検査する。重み、余分なファイル、リンク、欠落を拒否し、梱包後にも検査を行う。app-builder-lib 26.15.3 の処理順で beforePack の後にコピー対象を確定することを確認した。

## 検証と再現

専用作業ツリーの `apps/runtime-player` で実施した。

```powershell
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/controllers/tracking/hand-native.test.ts src/main/controllers/tracking/hand-tracking.test.ts src/main/role-composition/input-subsystem.test.ts src/main/runtime-player-main.test.ts src/controller-two-d-integration.test.ts src/main/stage/stage-model.test.ts
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/stage/three-d/packaging.test.ts
```

- 型検査と 6 ファイル 131 件、梱包試験 25 件が合格。機器未接続時の再試行、共通停止、2D・自律起動の回帰を含む。模擬子が停止を無視する場合も PID を取得しプロセスの終了を確認した。
- 独立レビュアーが hand-native 25 件、hand-tracking 8 件、梱包 25 件を再実行し 58 件合格。梱包試験はジャンクション作成が制限されたため承認環境で実施した。型検査と 2D・自律を含む他の回帰は実装担当の証拠を利用した。
- 実際の梱包と隔離起動は D が担当。C は実機、実 UDP、OBS、既存の配布物を操作していない。重みの同梱・自動取得は行わず、利用条件の判断は [D の調査](w0-d.md) を参照する。
