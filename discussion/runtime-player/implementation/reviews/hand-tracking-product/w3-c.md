# W3 C　Player への統合と独立レビュー

[製品判断](../../../architecture/hand-tracking-product.md)・[進行計画](../../orchestration/hand-tracking-product-plan.md)・[観測 v1](../../../architecture/hand-observation-v1.md)・[W1](w1-c.md)

## 実装と裁量

以下は `apps/runtime-player/src/` 起点。実装を画面、推定子管理、描画子への配送、上位制御に分け、レビューはプレビューと推定子の境界、接続全体と描画子の境界に分けた。

- `control/motion/hand-tracking-settings.tsx` と tracking-page、tracking-strip、`preload/hand-tracking-bridge*.ts` に配信者の 3D 用設定を追加。明示した間だけ設定画面で JPEG と同じ連番の骨格を表示。画面を閉じる、非表示、2D、共通停止、機器変更で解除する。配信出力に映像を渡さない。
- `main/controllers/tracking/hand-preferences.ts` は起動スロットの `hand-tracking.json` に version 1、enabled、cameraId を保存。未設定は OFF。hand-tracking、hand-run、input-bridge-handlers、three-d-tracking と `main/role-composition/input-subsystem.ts`、`main/stage/runtime-player-stage.ts` で接続の意思を顔の受信状態から分離。カメラ喪失や停滞では同じ ID に限り 1〜10 秒の間隔で再試行。手だけ OFF、モデル切替、反転、停止では旧世代を失効させ、子の終了を確認してから次を起動する。自律側ではカメラを起動しない。
- `main/controllers/tracking/hand-native.ts` が [推定子](../../../../../apps/hand-tracking-native/README.md) を管理。開発用ランチャーは RUNTIME_PLAYER_HAND_DIR で実行ディレクトリ、RUNTIME_PLAYER_HAND_MODEL で外部の重みを絶対パス指定する。重みは同梱しない。配布時の配置は W5 に残す。
- `main/stage/three-d/` の runtime-session、three-d-runtime、hand-transport は ready の supportsHandTracking が true のときだけ手を送る。handInput の observation と motionMirror、handAck の replyTo と ack 内の世代・連番を照合。handStop は観測 ACK を待たない。Windows QPC と Node の hrtime で受信待ちを含む齢を計算し、Unity 側でも再評価する。顔の送信枠や校正には依存しない。

## 独立レビュー

- UI と推定子は 2 回目で合格。初回に表示先の例外と stderr 障害が観測を止める経路を指摘。プレビューだけを止めるよう修正し、次の観測と明示停止を確認。独立再実行は模擬子 23 件、tracking-strip 11 件、tracking-page 3 件、preload 7 件の計 44 件合格。
- 上位制御と Unity 接続は 1 回目で合格。模擬受信機と一時スロットで hand-tracking.test.ts を独立再実行し 7 件合格。設定復元・異常、顔開始失敗、反転・2D 往復、遅い終了、旧通知、同一機器への復帰、設定画面限定のプレビューを確認。Unity の StageTransport と外枠・時刻・停止を照合。手配送と模擬 Unity の 76 件、画面と preload 等の 187 件は実装担当の試験結果を利用した。件数は全体試験と重複する。

## 再現

専用 worktree の `apps/runtime-player` から実施。全体試験は別パッケージの SDK がないため初回 9 件が起動せず、`apps/soul/agent` で `npm.cmd ci --offline --ignore-scripts --no-audit --no-fund` を行った。Windows のリンク・プロセス起動制限のある試験は承認環境で実施した。

```powershell
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts --maxWorkers=4 --minWorkers=1 -t '^(?!.*excludes a second real listener on an OS-assigned port)' --reporter=dot
node src/control/motion/tracking-strip.keyboard.mjs
```

型検査とオフラインの模擬画面操作試験に合格。全体は 209 ファイル合格・1 ファイルスキップ、1,966 件合格・6 件スキップ。実 UDP を開く 1 件は明示除外、残りは条件付き。C は実機カメラと実 UDP を使っていない。本人による初回・再起動・手だけの停止と、実機の占有・解放・映像の向きはこのレビューの対象外。
