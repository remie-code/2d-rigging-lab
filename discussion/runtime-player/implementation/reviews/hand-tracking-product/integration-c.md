# 統合 C　Runtime Player と GPU 完了待ち

master `a3da0dc2` との統合後、独立レビュー第 1 回で合格。製品コードの追加修正なし。[手の接続](w3-c.md)・[梱包](w5-c.md)・[GPU 完了待ち](../stage3d-gpu-wait.md)

## 統合箇所の確認

- `apps/runtime-player/src/main/stage/three-d/runtime-session.ts` は手の ACK を顔や通常制御の応答から分ける。手の停止で観測 ACK を待たず、手の配送を閉じて顔の入力を停止し、出力の解放と子の停止に進む。起動 30 秒、通常制御 5 秒、停止 3 秒の期限を維持する。hand-transport.ts は同期送信失敗の影響を手に限定する。
- Unity 側の StageTransport は手の ACK を通常の制御キューの外で返す。StageHost は送信処理の進行を確認してから手を含む姿勢・描画・送信を更新する。出力を解放できない場合は OUTPUT_FAILED を通知し、親は正常停止として扱わない。
- runtime.fixture.mjs の解放未確認・停止中の致命的エラーと手の入力・応答の各ケースを照合。手の ACK が停滞しても顔と出力制御が進むこと、出力解放未確認を手の終了で隠さないことを確認した。

## 検証

専用 worktree の `apps/runtime-player` から実行。型検査成功。全体 209 ファイル合格、1 ファイルスキップ。1,986 件合格、6 件スキップ。実 UDP を開く 1 件を明示除外し、他は条件付き。独立レビュアーは模擬 Unity 46 件と手配送 31 件を再実行し 77 件合格。独立再実行分は全体件数に含まれる。

```powershell
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts --maxWorkers=4 --minWorkers=1 -t '^(?!.*excludes a second real listener on an OS-assigned port)' --reporter=dot
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts --no-cache --maxWorkers=1 --minWorkers=1 src/main/stage/three-d/three-d-runtime.test.ts src/main/stage/three-d/hand-delivery.test.ts
```

C では実機・実 UDP・OBS の操作、GPU 待機時間の実測や配布ビルドを行っていない。製品梱包と隔離環境での確認は D に引き継いだ。
