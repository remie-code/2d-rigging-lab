# Runtime Player の Spout2 送信ヘルパー

Windows x64、Visual Studio 2022 の C++ ビルドツール、Windows SDK と外部の Spout2 2.007.017 のソースを使う。送受信には同じ Windows セッションと Direct3D 11 の共有テクスチャに対応する同一 GPU が必要。以下はリポジトリ直下で実行する。

## 配布用のビルド

```powershell
$env:SPOUT2_ROOT = 'C:\workspace\remie\code\avator-player\apps\desktop\third_party\spout2'
.\apps\runtime-player\native\spout2\build.ps1
```

`-SpoutRoot` でも SDK を指定できる。SpoutDX と SpoutGL の必要なソースを静的リンクし、SDK の LICENSE を複製する。配布時はビルドの成功を確認し、`native/spout2/out/production/` の **spout2-sender.exe と Spout2-LICENSE.txt の両方** を electron-builder の extraResources で `spout2/` に入れる。実行ファイルは asar の外に置く。開発時はこの production ディレクトリ、配布時は `process.resourcesPath` 以下の `spout2/spout2-sender.exe` を [createSpout2Output](../../src/main/outputs/spout2/spout2-output.ts) の helperPath に渡す。preloadPath は [専用 preload](../../src/preload/spout2-preload.ts) を electron のみ外部依存にしてまとめた単独 CJS を指す。

通常版は標準の送信元一覧を使う。Spout2 が新規登録時にアクティブな送信元を切り替えるため、直前の送信元が残っていて現在も自分が選択中なら登録直後に戻す。登録と復元は別操作で、一時的な切替や他アプリによる選択変更との競合があり得る。受信側では送信名を明示する。

## ホストとの通信

- 引数は `send RiggingLab-Stage-<slotName> 1080 1920`。標準入力は 1 枚あたり幅 × 高さ × 4 バイト、下の行から上の行へ、行末の余白なし、乗算済み RGBA8。ヘルパーは上下反転し、透明画素の RGB を 0、半透明は各色を 255 倍して α で割り、四捨五入して 255 以下に収める。出力はストレート α の DXGI_FORMAT_R8G8B8A8_UNORM。
- 共有ミューテックスを D3D11_QUERY_EVENT の完了まで保持する。最初の書き込みと送信名の確認後、標準出力に一度だけ改行付き JSON `{"name":"RiggingLab-Stage-main","width":1080,"height":1920}` を返す。受信完了の通知はない。同名競合、SDK の改名、GPU 待機失敗、空入力、フレーム途中の切断等は標準エラーと終了コード 1 で知らせる。正常なフレーム境界で EOF を受けると送信登録とデバイスを解放して終了コード 0 を返す。

## 隔離試験

通常版は起動しない。専用版は送信元一覧とアクティブ選択の共有メモリ名を [隔離受信機](../../../../experiments/player-2d-spout/native/README.md) と合わせる。変更するのは Git 管理外の `out/obj-isolated/SpoutSenderNames.cpp` のみ。事前に実行ファイル内の通常名の不在と専用名の存在を検査する。送信名は Windows セッション内で共有するため `RiggingLab-Stage-test-<UUID>` を毎回生成する。GPU は共有するので他の計測や配信と重ねない。

```powershell
.\apps\runtime-player\native\spout2\build.ps1 -Isolated
.\experiments\player-2d-spout\native\build-watch.ps1 -SpoutRoot $env:SPOUT2_ROOT -Isolated -SyncSender
.\experiments\player-2d-spout\native\build-watch.ps1 -SpoutRoot $env:SPOUT2_ROOT -Isolated
node --test experiments/player-2d-spout/product-check.test.mjs
node experiments/player-2d-spout/product-smoke.mjs
node experiments/player-2d-spout/product-run.mjs
```

- [product-smoke](../../../../experiments/player-2d-spout/product-smoke.mjs) は `out/isolated/spout2-sender-isolated.exe` に 9 × 4 の合成画像を送る。別プロセスで全画素、先頭と末尾のマーカー、同名拒否、通常終了、強制終了、途中 EOF 後の同名再取得を検査する。追加の引数で既存の r2242 標準姿勢の 1080 × 1920 の `stage.rgba` を指定できる。
- [product-run](../../../../experiments/player-2d-spout/product-run.mjs) は [実験の前提](../../../../experiments/player-2d-spout/README.md) と同じ r2242 を読み取る。新規プロファイルの Electron で独立した基準描画を行い、窓を閉じてから製品の送信経路を開始し、停止・再開する。初回と再開後の受信画像を基準描画から求めたストレート α と比較し、白黒背景への合成も全画素で確認する。Player 本体、OBS、入力サーバーは起動しない。
- 結果は `experiments/player-2d-spout/out/product-*/` の report.json と受信 RAW に残る。実モデル試験の verified PNG は受信画素との一致を確認した基準画像から作る。frame が 0 の場合は接続から 100 ms 以上後のスナップショットで、更新頻度や連続性は判定できない。白黒合成は CPU 上で行い、OBS での表示は検証範囲外。
