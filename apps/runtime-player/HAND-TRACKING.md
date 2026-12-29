# Runtime Player で手の仕草を使う

## 配布版の初回設定

Windows x64、DirectML 対応 GPU、Media Foundation で 1280×720・約 30 fps を取得できるカメラを使う。推定子は x64 の MSVC ランタイムを使う。Python と開発用の環境変数は不要。

1. 配信者用の Player で 3D モデルを開く。設定の「トラッキング」から「手のトラッキング（3D）」を開く。手は初期状態でオフ。
2. 自分で利用条件を確認した対象の RTMW 重みを、通常は `%APPDATA%\@private-2d-rigging-lab\runtime-player\hand-tracking\end2end.onnx` に置く。`--user-data-dir` を指定した場合は指定先の直下に `hand-tracking\end2end.onnx` を置く。起動スロットや衣装を切り替えても同じファイルを使う。未配置時は対応 3D モデルでカメラを選択し、接続中に手をオンにすると設定に配置先の案内が出る。配置後は手をオフにしてからオンに戻す。
3. 「カメラ」を選び「手の動きを反映」をオンにする。顔と手は共通の接続・停止操作を使う。すでに接続中なら手も開始する。カメラと有効設定は起動スロットごとに保存する。
4. 画角を確認する間だけ「プレビューを表示」を押す。実写と骨格は設定画面だけに表示される。左右反転は顔と共通。手だけを止めるには「手の動きを反映」をオフにする。

重みは配布物に含めず、自動取得もしない。対応する `end2end.onnx` の SHA-256 は `68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76`。利用・再配布の判断は[調査記録](../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w0-d.md)を確認する。

カメラの取り外しや占有時は、同じ機器が使えるようになると再接続する。別の機器を使うときは「一覧を更新」して選び直す。推定失敗時は重みの一致と GPU の状態を確認する。手が停止しても顔と配信は継続する。2D に切り替えると設定を残してカメラを解放する。自律用 Player はカメラを開かない。

## Windows 用の梱包

通常の Spout2 と Stage3D の本番ビルドに加え、[推定子](../hand-tracking-native/README.md)を用意する。以下は PowerShell 7 で `apps/runtime-player` から実行する例。出力先には新しい外部フォルダーを使う。既存の配布物に上書きしないよう、梱包用の作業ツリーを分ける。

```powershell
$release = 'D:\builds\player-hand-runtime'
..\hand-tracking-native\build-release.ps1 -OutputRoot $release -OrtPackage 'D:\sdk\ort.zip' -DmlPackage 'D:\sdk\dml.zip'
$env:HAND_TRACKING_RELEASE_DIR = Join-Path $release 'release\hand-tracking'
pnpm.cmd run pack
```

`HAND_TRACKING_RELEASE_DIR` は梱包時だけ必要。ポータブル版を作るときは同じ準備で `pnpm.cmd run dist:win` を使う。開発版の実行で推定子を指定するときだけ `RUNTIME_PLAYER_HAND_DIR` と `RUNTIME_PLAYER_HAND_MODEL` にそれぞれ実行ディレクトリと外部重みの絶対パスを指定する。

梱包前に入力を検査して electron-builder の `extraResources` に追加し、コピー後に `resources/hand-tracking` を再検査する。許可するのは `rtmw-camera.exe` と[固定の DLL 3 件・通知文書 6 件](../hand-tracking-native/release-sha256.json)だけ。DLL と文書はバイト単位の SHA-256 を照合し、実行ファイルは x64 PE とコマンド識別文字列を検査する。実行ファイルの出所や動作まではこの検査で保証できないため、指定のビルド手順を使う。

## 確認

- 単体試験は `pnpm.cmd exec vitest run -c vitest.config.ts src/main/stage/three-d/packaging.test.ts`。一時ディレクトリで欠落、改変、ジャンクション、余分なファイル、別置きの重みの混入を検査する。カメラや UDP は使わない。
- 梱包後は開発用変数のない環境で、手がオフの状態と、重み未配置時の案内を確認する。実機確認は本人の開始後に限る。手を有効にしてプレビューを閉じ、配信映像に実写が入らないこと、手だけの停止で顔が動き続けること、再起動時の機器の復元、共通停止・終了後のカメラと子の解放を確認する。
