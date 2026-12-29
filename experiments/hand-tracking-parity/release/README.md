# W5　本人用 Windows 製品版

## 使い始める

本人の Windows アカウントで %LOCALAPPDATA%\Remie\RuntimePlayer-Hand\v1\Start-Player.cmd を開く。既存のタスクバーのショートカットは従来版を指す。新しい実行ファイルの直起動では専用の保存先が指定されないので、今回の確認には必ずこの起動ファイルを使う。

1. 初回は通常衣装。手、顔の自動受信、Spout2 とブラウザー出力は OFF。設定は専用の data\slots\hand-release に残る。既存版や他の確認版と同時に同じ入力や送信名を使わない。
2. 人物名「Remie」から「人物と姿を選択」を開き、「3D Remie v1.8 Furisode」で振袖、「3D Remie v1.8」で通常衣装に切り替える。
3. 本人が接続するときだけ、[手の設定](../../../apps/runtime-player/HAND-TRACKING.md)でカメラを選び「手の動きを反映」をオンにして「開始」。自動受信の設定を変更した場合は次回起動にも反映される。
4. 従来版に戻すには「停止」してこの Player を終了し、従来のショートカットを使う。新しい設定や編集中の登録は従来版と同期しない。

## 保管範囲

- win-unpacked は未署名の製品ビルド。モデルと設定はこの外に分離した。models は通常衣装と振袖の実体。data は登録、専用スロット、本人保有分から複製した hand-tracking\end2end.onnx を含む。登録中の他の 3 件は従来のモデルパスを参照する。登録が絶対パスのため設置フォルダーを移動しない。
- 実行時には実験・開発環境、B の中間出力、D の試験領域、Python や Node.js の別途導入は不要。[Windows のランタイムと GPU 要件](../../../apps/hand-tracking-native/release.md)を確認する。
- 本人ローカル限定。フォルダーや重みを他者に渡さない。[利用条件](../../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w0-d.md)の確認は未完了。収益化配信と第三者配布は保留。

## 専用作業ツリーで再現する

このフォルダーのスクリプトは今回の環境に限定した製造・検証手順。一般のビルドは [Player の梱包手順](../../../apps/runtime-player/HAND-TRACKING.md)を参照。PowerShell 7、pnpm 10.12.1、依存を導入した新しい専用 worktree、Visual Studio C++ x64、Spout2 2.007.017、[通常版 Stage3D と両衣装](../../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w5-b.md)、[診断抑止を含む推定子](../../../apps/hand-tracking-native/release.md)を用意する。A/w5/release/hand-tracking、B/<Stage>/apps/player-3d/local/build、B/<Models>/models、空きのある限定 ACL の D と、今回の本人所有の重みが必要。

~~~powershell
$dir = 'experiments/hand-tracking-parity/release'
$run = [guid]::NewGuid().ToString('N')
$stage = '<Bの製品版Stage3DのID>'
$models = '<Bの製品モデル出力ID>'
$sha = '<Aが最終ビルドで記録したrtmw-camera.exeのSHA-256>'
$version = 'v2'  # 未使用の番号
pwsh.exe -NoProfile -NonInteractive -File "$dir/stage.ps1" -Run $run -Stage $stage -SpoutRoot '<Spout2 SDKの絶対パス>'
pwsh.exe -NoProfile -NonInteractive -File "$dir/pack.ps1" -Run $run -CameraSha $sha
pwsh.exe -NoProfile -NonInteractive -File "$dir/install.ps1" -Run $run -Models $models -CameraSha $sha -Version $version
pwsh.exe -NoProfile -NonInteractive -File "$dir/smoke.ps1" -Run $run -Version $version
~~~

各行の正常終了を確認してから次へ進む。stage は専用ツリーの未使用のビルド先だけに通常版を準備。pack は型検査、electron-vite、electron-builder --dir --x64 の順で実行する。標準の pack から出力先を D/<run> に変更し、署名証明書の自動探索を無効化した。インストーラーや自動更新の作成は行わない。

install は既定登録の v3・改訂 12・5 件と今回の両衣装を前提とする。通常・振袖の両バンドルと旧マニフェストを照合し、追加の指・袖定義以外に違いがあれば中止する。保護した新規版以外へは配置しない。途中失敗時はそのフォルダーを起動せず、新しい版番号でやり直す。smoke は未使用の初期設定から別の検査用プロファイルを D に作成する。既存の設定や本人用の設定を操作しない。

## GPU 待機処理を統合した後の再検査

統合版の検査には専用作業ツリーで新しく作った Stage3D と通常版の送信子を使う。上記の stage.ps1 と pack.ps1 を未使用の出力先で実行し、次のコマンドで本人用の設置を行わずに検査できる。W5 用の install.ps1 と smoke.ps1 はこの検査には使わない。

~~~powershell
pwsh.exe -NoProfile -NonInteractive -File "$dir/integration.ps1" -Run $run -Stage $stage -Models $models -CameraSha $sha
~~~

同じ D/<run> に新規 test-client と一時プロファイルを作る。pack の中身を複製して照合し、5 件の登録と新しい両衣装を読み込む。手をオンにして架空の機器を保存し、振袖を選択する。再起動して振袖と手の設定を確認してから手をオフにし、通常衣装に戻す。実機・UDP・配信を開始しない。test-client は検査専用で、重みと個人設定を含む。反映候補は D/<run>/win-unpacked だけとする。

## 既存版への反映を後で行う場合

今回の設置は別置きで完了する。既存タスクバーの切替、旧登録の変更、配布先の上書きは実施しない。将来の反映は本人が対象を決めた後、次の順で行う。

1. 元の作業場所にある GPU 待機関連の未コミット変更と製品ブランチとの差分を確認する。必要な変更を統合した別の製品ビルドで再検証する。元の実行先、引数、両モデルの参照先を記録する。
2. 全スロットを停止し、既存のアプリと共通データ・スロットの設定を非公開の別領域にバックアップする。旧版を残して新しい起動先を用意する。本人用の別置きを使い続ける場合は専用起動ファイルのショートカットだけでよい。
3. 既存登録も変更する場合は、元のモデルを全ステージから外し、[参照先の変更](../../../packages/stage3d-exporter/README.md)で同じパッケージ ID の新しいマニフェストに一つずつ切り替える。既存の共通データを使う場合、重みはその共通データ直下に別途必要。今回の登録ファイルで既存の登録を上書きしない。
4. 新版の接続・出力とモデル選択を確認してから起動先を切り替える。不具合時は新版を停止し、変更した参照先を元のマニフェストへ戻してから元の起動先に戻す。必要な場合のみ全スロット停止中に退避データを復元する。

## 通常版反映後の隔離検査

今回の統合版は[通常版への切り替え手順](../deploy/README.md)を適用した。反映後の Check が成功し、本人が通常設定で初回起動する前に以下を実行する。$run は integration.ps1 の梱包 ID、$deployment と $digest は切り替え準備の Run と Plan。起動前と終了後に同じ計画で Check を実行する。

~~~powershell
pwsh.exe -NoProfile -NonInteractive -File "$dir/installed.ps1" -Run $run -Deployment $deployment -ExpectedPlan $digest
~~~

通常の実行ファイルに試験専用の --user-data-dir とスロットを指定する。本人の設定での起動は行わない。検査後に通常のタスクバーから起動する場合は従来の設定が適用される。
