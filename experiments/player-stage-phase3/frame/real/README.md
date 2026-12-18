# Remie 2D の配信枠を実画像で確認する

Windows のリポジトリ直下で実行する。通常の Player や OBS は起動しない。旧設定は試験専用に作った倍率 1.75 と pan (−171, 260) で、製品の変換関数で (234, 980) に移して全画像で共用する。通常プロファイルは読み書きしない。

- `node --test experiments/player-stage-phase3/frame/real/check.test.mjs` で透明帯と片目の位置ずれを検出する CPU 試験を実行する。
- `node experiments/player-stage-phase3/frame/real/run.mjs` で隔離版 helper と受信機のバイナリを確認し、製品ソースから一時ディレクトリにビルドする。Electron は起動しない。
- GPU の利用順が来たら上のコマンドに `--gpu` を追加する。アプリの通常ビルドは使わない。各実行の `local/run-*/` に専用プロファイル、Remie rev 2242 の複製、ビルド、PNG、RGBA、JSON を置く。
- 合格後、PowerShell 7 で `& ./experiments/player-stage-phase3/frame/real/compare.ps1 -Run run-XXXXXX` を実行すると、結果フォルダーに `comparison.png` ができる。末尾は実行時に出力されたフォルダー名に置き換える。既存の合成処理で出した透過 PNG を同じ座標と縮尺で並べ、右辺と旧枠の位置を示す。表示範囲は y=460〜1099、頭部の計測は顎の下の長い髪を除く y=400〜1019。

前提は [Spout2 の隔離版](../../../../apps/runtime-player/native/spout2/README.md) と [隔離した独立受信機](../../../player-2d-spout/README.md) のビルド済み実行ファイル、`run.mjs` に指定したローカルの Runtime Export。両方の実行ファイルに専用名簿の文字列があり、通常名簿の文字列がないことを検証する。Spout2 の送信名は実行ごとに生成する `RiggingLab-Stage-test-<UUID>`。入力や配信用のサーバーを開かず、モデルに顔 X/Z と身体 Z の固定値を渡す。

`neutral`、`old`、`wide`、`reduced` の順で正面、傾き、左右各 270 拡張、同じ範囲の 2/3 解像度を比較する。`report.json` には顎までの右余白、旧枠からはみ出した虹彩の赤い画素数、両目周辺の一致位置、全画面の RGBA 平均絶対差を記録する。虹彩の範囲と色はこのモデルと姿勢専用。ブラウザは製品の Browser Source 描画アダプターに直接渡し、中央の画像と枠外の透明帯を検証する。HTTP、WebSocket、OBS の表示や操作は対象外。

`render.json` は GPU、姿勢、構図、送信前・中・解放後の照会と独立受信結果を記録する。受信画像はプレビューの乗算済み RGBA の変換結果とストレート α・白背景・黒背景で全画素比較する。`build.json` にはバイナリと一時ビルドのハッシュを残す。
