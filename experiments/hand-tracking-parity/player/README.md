# W3・W4　本人確認用 Runtime Player

専用 worktree 直下から PowerShell 7 で実行する。通常版の Electron と Stage3D を専用の保存先で起動する。既存の Player やモデル登録先、配布物、OBS 設定を更新しない。

## 準備と接続なしの確認

事前に A のカメラ推定子、本人保有の既存 ONNX、B の検証用通常衣装と通常版 Stage3D、W1 で準備した限定 ACL の D が必要。既存の Electron 42.4.1 キャッシュ、Spout2 SDK、Visual Studio の C++ ビルドツール、専用 worktree に導入済みの依存を使う。各コマンドが成功したことを確認して次へ進む。

~~~powershell
$dir = 'experiments/hand-tracking-parity/player'
$run = [guid]::NewGuid().ToString('N')
$stage = '<Bの通常版ビルドID>'
pwsh.exe -NoProfile -NonInteractive -File "$dir/prepare.ps1" -Run $run
pwsh.exe -NoProfile -NonInteractive -File "$dir/build.ps1" -Run $run -Stage $stage
pwsh.exe -NoProfile -NonInteractive -File "$dir/start.ps1" -Run $run -Check
~~~

- prepare.ps1 は product/D の下に新しいフォルダーを作る。本人、管理者、SYSTEM のみに制限し、通常衣装の指ありモデルを複製、手専用スロット hand-gate に選択を保存する。Electron のキャッシュとモデルのハッシュを照合し、Spout2 の通常版ヘルパーを新規にビルドする。配信者用の trackingHost を使用する。
- build.ps1 は B の通常版を同じ構成で複製し、既存の Stage3D と Spout2 の資材検査を実行。electron-vite の出力先を新しい外部フォルダーに限定する。実験用の重みを同梱しない。
- start.ps1 は A の外部 w2-camera を RUNTIME_PLAYER_HAND_DIR、既存 w2/end2end.onnx を RUNTIME_PLAYER_HAND_MODEL に指定する。Electron の開発用起動なので、これらのローカル資材と専用 worktree は検証中だけ必要。配布手順には使わない。
- -Check は初期設定を別フォルダーへ複製して起動する。実際の通常版 3D プレビュー、自動受信 OFF、手 OFF、送信停止を検査する。設定画面の橋渡し API で合成機器 ID と手 ON を保存し、アプリを終了・再起動して同じ値と未接続状態を照合する。カメラと UDP の開始操作を行わない。試験用保存先は本人用から分離する。

## W4 の衣装切り替え

W3 の保存先はそのまま残す。上記の手順で新しい $run と袖補正を含む B の通常版 $stage を使い、prepare.ps1 の行だけを次に置き換える。

~~~powershell
pwsh.exe -NoProfile -NonInteractive -File "$dir/prepare.ps1" -Run $run -Sleeves '<Bの袖付き検証モデルID>'
~~~

通常衣装と振袖のモデルを同じキャラクターに登録する。両方の指定義とバンドルのハッシュ、振袖の袖定義 4 件を検査する。-Check では通常衣装から振袖への変更、再起動後の振袖の復元、通常衣装への切り戻しも確認する。本人用の最初の選択は通常衣装のまま。

## 本人による初回と再起動

~~~powershell
pwsh.exe -NoProfile -NonInteractive -File "$dir/start.ps1" -Run $run
~~~

同じ保存先の Start-Player.cmd からも起動できる。再起動は Player を終了してから同じ起動方法を使う。prepare.ps1 と build.ps1 は初回の準備だけに使う。

1. 通常衣装が表示され、顔と手が停止していることを確認する。Spout2 とブラウザー出力も初期 OFF。
2. 「設定」の「トラッキング」で「カメラ」から EMEET C960 を選び、「手の動きを反映」を ON にする。「開始」で顔と手を開始する。実写が必要なときだけ「プレビューを表示」を押す。
3. 手だけ OFF にしても顔が引き続き動くことを確認する。もう一度 ON にし、共通の「停止」で止める。
4. 同じ保存先で再起動し、選んだカメラと手の設定を確認する。自動受信を本人が ON に変更した場合、次の起動ではその設定に従う。

W4 では操作画面の人物名「Remie」を押し、「人物と姿を選択」で「3D Remie v1.8 Furisode」を選ぶ。「3D Remie v1.8」で通常衣装に戻る。両方で同じ動きを試し、挙手時の顔の隠れ方、手を振る間の袖の動きと貫通、腕を下げた後の戻り方を比べる。

実機を開かずに行う競合・異常終了・非表示時の送信試験は[別の回帰手順](../regression/README.md)に従う。
