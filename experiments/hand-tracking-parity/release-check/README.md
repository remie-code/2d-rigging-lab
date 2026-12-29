# 配布版の起動と終了を検査する

専用 worktree のルートで PowerShell 7 を使う。既存の制限 ACL のある `product/D/<Package>/win-unpacked` と `product/B/<Models>/models/remie` を指定する。どちらも 32 桁の小文字 16 進 ID で、実データや配布物はリポジトリに入れない。

```powershell
pwsh -NoProfile -NonInteractive -File experiments/hand-tracking-parity/release-check/run.ps1 -Package $packId -Models $modelId
```

実行ごとに外部の `product/D` に新しい制限 ACL のディレクトリを作る。初回、2D 自律、2D トラッキングは配布用 exe を直接起動。手の設定ファイルは用意せず、自動受信、チャンネル自動開始、Spout2、ブラウザ出力は各プロファイルで事前に停止する。実際の自動受信時の挙動は対象外。

3D の機器なし試験では配布物を同じ試行内に複製し、カメラ子プロセスだけを .NET Framework の csc で作った模擬機器に置き換える。空の一覧を返した後、再列挙を保留して親を閉じる。実カメラ、UDP 受信、OBS 接続、重み読み込みは行わない。試行内の各 `exited.json` に終了を確認した PID を、全項目成功時のみ `result.json` を残す。観測時点の直接の子と、3D では専用コピーの Stage3D・列挙中の子が対象。

## GPU 待機処理と手の統合試験

```powershell
pwsh -NoProfile -NonInteractive -File experiments/hand-tracking-parity/release-check/gpu.ps1 -Package $packId -Models $modelId
```

こちらは配布版の通常 Spout 名簿に毎回新しい UUID の専用名を一時登録する。配信や他の負荷検査と重ならない時間帯に実行する。Stage3D、StageSpout.dll、名簿照会用の helper は指定 pack のものを使用する。手入力と Stage 制御は同じ版の Player ソースを Node から呼ぶ。Electron の接続操作は顔の UDP 受信も開始するため、この試験では行わない。

通常の DLL と Assembly に StageTakeWaitEvent があり、試験用の計測や遅延注入がないことを確認する。非表示のまま合成の手入力を2回開始し、Spout の停止中も ACK が増え、手の停止中も送信名が残ること、送信の再開と親からの通常停止で登録が消えることを調べる。外部の試行フォルダーに stage3d.log と gpu-result.json を保存する。登録確認は受信映像や送信 FPS を測っていない。製品版の長時間 GPU 待ちを強制する試験は含まない。
