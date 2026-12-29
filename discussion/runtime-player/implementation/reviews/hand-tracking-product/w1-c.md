# W1 C　観測と入力配送

[計画](../../orchestration/hand-tracking-product-plan.md)・[契約](../../../architecture/hand-observation-v1.md)・[合成例](../../../architecture/hand-observation-v1.json)・[W0 調査](w0-c.md)

## 実装と裁量

- `apps/runtime-player/src/main/stage/three-d/hand-observation.ts` は A の観測 1 件を UTF-8 バイト列で受ける。16 KiB 上限、正確な項目、点数・数値・保持の整合を検証し、異常なら内容を記録せず null を返す。
- 同ディレクトリの `hand-delivery.ts` は世代と反転を開始時に固定する。顔と独立した送信枠と最新待機 1 件だけを持ち、逆順、停止世代、古い ACK を無視する。受信時に前区間の滞留分、送信時に C の待機分を加算し、120 ms 超を落とす。遅延計測を注入するのは W1 の模擬時計と W3 の実配線で同じ契約を使うため。
- `apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts` はトップレベルの fingers 省略を許容し、存在時は 30 件の非空 role / path を検証する。役割の完全性とボーン解決は Unity が担当する。

## 検証

専用 worktree のルートで以下を実施。pnpm のツール用リンク作成がサンドボックス内では EPERM になったため、承認された環境で同じコマンドを再実行した。

```powershell
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts src/main/stage/three-d/hand-delivery.test.ts src/main/models/three-d/stage3d-manifest.test.ts
pnpm.cmd --dir apps/runtime-player typecheck
```

- 79/79 合格。手 31 件は合成例、不正値、部分欠測、保持、世代交代、停止、反転、逆順、鮮度境界、ACK 停滞中の顔と手の独立を含む。モデル 48 件は旧形式と任意の 30 件、null・件数・空欄の拒否を含む。型検査成功。
- W1 は受信済みの 1 件と送信コールバックの契約まで。実際の LF 分割、時計の照合、IPC 滞留の上限、停止・監視、設定画面、起動時の機能照合は W3 で統合する。実機、カメラ、UDP は起動していない。

## 独立レビュー（1 回目、全 1 回）

**判定　W1 C 合格。** 共有例、観測 v1、製品判断と実装・試験を照合。点数、欠測と保持、撮影順、世代、反転、120 ms 境界が StageHandInbox の受信条件と整合する。停止で待機と送信枠を破棄し、同じ seq でも旧世代の ACK では新しい枠を解放しない。顔と手は片方の ACK が停滞しても他方を送れる。旧モデルと指 30 件付きの登録結果は同じ。Player は件数と非空項目までを検証し、役割の完全性とボーン解決は B に委ねる分担で妥当。

独立再実行はルートの `node_modules/.bin/vitest.cmd run --root apps/runtime-player -c vitest.config.ts` に上記 2 ファイルを指定。初回は既存のジャンクション作成 2 件が EPERM、承認環境では手 31/31、モデル 48/48 が合格。型検査は上記の実装担当の結果を参照。W3 で両 IPC 区間の滞留上限と ACK 停滞からの再開、実際の停止通知を検証する。実機・UDP は未使用。
