# W3 入力の回帰と非表示 Spout 送信

実機、UDP、OBS、本番の Spout 名簿は使わない。専用 worktree 直下で PowerShell 7、Node 24、インストール済みの依存、Visual Studio C++、.NET Framework、既存 Spout SDK を使用する。検査用の外部 D フォルダーは本人・管理者・SYSTEM に限定。実験側は隣の hand-tracking に置いた 4f3990d4 のまま参照する。

~~~powershell
$dir = 'experiments/hand-tracking-parity/regression'
pwsh.exe -NoProfile -NonInteractive -File "$dir/prepare.ps1"
# 出力先フォルダー名と最終行の模擬カメラ SHA-256 を指定する
$run = '<小文字16進32桁>'
$mockSha = '<16進64桁>'
pwsh.exe -NoProfile -NonInteractive -File "$dir/roles.ps1" $run $mockSha
node --experimental-transform-types "$dir/hidden.mjs" $run $mockSha
# B の検証版のビルド後、ほかの GPU 試験と重ねずに実行
$stage = 'C:/workspace/remie/private/hand-tracking/product/B/<試行>/apps/player-3d/local/build-isolated'
node --experimental-transform-types "$dir/hidden.mjs" $run $mockSha $stage
~~~

- prepare.ps1 は専用の新規ディレクトリで既存の隔離版 Spout 補助プログラムと Camera.cs をビルドする。後者は共有の合成観測を QPC 時刻で送るだけで、カメラの API は呼ばない。機器の占有には排他的なファイルロックを使い、競合すると終了コード4を返す。テスト間で同じ模擬機器を共有するため順番に実行する。
- roles.ps1 は既存の入力構成・Stage・Spout 制御・手配送のテストと roles.test.ts を実行する。Electron 窓と IPC、顔受信器、Stage への手経路は模擬し、製品の入力構成、手の子管理、2D マッピング、自律フレーム生成器を同一テスト内で動かす。2D 中に手の子を開かず、3D に移ると競合解消後に再接続し、2D に戻ると停止する。再度 3D に移って手だけを OFF にする間も顔が更新され、自律側がフレームを送り続けることを確認する。2台の Electron ウィンドウによる試験は含まない。
- hidden.mjs は製品の HandNative と HandRun を使う。模擬子の占有、解放後の再試行、稼働中の模擬子だけを強制終了、エラーからの再開、EOF による停止を検査する。第3引数を省けば Unity は起動しない。
- 第3引数を渡した場合、隔離版の実行名、DLL と SDK の共有メモリ名、コピー元とのハッシュ一致を照合する。W1 の通常衣装検証マニフェストと製品のループバック TCP 送受信を用い、顔なしで手の ACK を確認する。プレビューは非表示のまま、競合、稼働、異常終了、再開、手停止後の各区間で送信者を確認し、各300 msの間に複数回の描画と送信があったかを外部の QPC 記録で検査する。終了後は隔離名簿からの解放も確認する。これは送信継続の検査で、OBS の受信確認や負荷計測を含まない。
