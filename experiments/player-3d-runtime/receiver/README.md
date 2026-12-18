# Wave 1 の 3D Spout2 受信確認

Windows、Python 3.11、Pillow 12.1.1 で確認。リポジトリのルートから実行する。
2D 側の `native/out/probe.exe` が未作成の場合のみ、先に `./experiments/player-2d-spout/native/build.ps1` を実行する。

Unity が `RiggingLab-W1-Remie3D` として同じ静止画を繰り返し送信し、`experiments/player-3d-runtime/local/evidence/sender.png` を保存した後に実行する。別の比較用 RGBA PNG は第 1 引数で渡せる。受信待ちは既定 10 秒で、`--timeout-ms` で変更できる。

```powershell
python experiments/player-3d-runtime/receiver/verify.py
```

実行ごとに Git 除外済みの `receiver/out/capture-*/` を作り、保存先を表示する。受信した上から下の RGBA8 を変換せずに `received.rgba` と `received.png` に残す。比較対象は `sender.png`、受信ログは `probe.log`。ストレート α として合成した `received-black.png` と `received-white.png` で髪先や輪郭の縁・欠けを目視する。

`report.json` の `direct` はそのまま、`flippedVertically` は上下反転時の送信画像との差。`black` と `white` は各背景に合成後の差。誤差は RGBA 順、合成後は RGB 順で 0〜255。受信 α の 0、1〜254、255 の画素数を記録する。静止画の検査では RGBA が完全一致し、上下反転を区別でき、完全透明と完全不透明の両方があれば終了コード 0、その他は 1。送信側の描画品質や実際の OBS 上での表示は別途確認する。

`probe.frame` が 0 の場合、CLI は接続後 100 ms 以上待って新規フレームの通知を確認するが、フレーム番号の増加は確認できない。

模擬テストは `python experiments/player-3d-runtime/receiver/test_verify.py -v`。一時ファイルと模擬受信結果だけを使う。
