# 通常版への切り替えと復旧

本人の Windows セッションで実施する。親の統合済み版を梱包し、[製品の検査](../release/README.md)と隔離設定のスモークを済ませる。配布物は未署名で、本人のローカル利用に限定する。重みの収益化利用と第三者配布については [W0 の確認範囲](../../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w0-d.md)を参照。

## 変更範囲

- タスクバーの「Runtime Player」は引数なしのまま、参照する既存の apps/runtime-player/dist/win-unpacked を統合版に切り替える。
- 通常衣装と振袖の model.stage3d.json だけを専用版 v1 の検査済み定義に置き換える。実際の登録先、パッケージ ID、両方の avatar.bundle、既存項目が一致し、追加項目が両衣装の指と振袖の袖であることを先に検査する。
- 専用版 v1 の本人所有の重みを、通常版の共通データ直下 hand-tracking/end2end.onnx に本人・管理者・SYSTEM 限定で別置きする。既存の hand-tracking がある場合は中止する。
- 登録、顔の自動接続、出力、その他の設定、ショートカットは書き換えない。初回起動でも通常版の保存済み設定が有効になる。検査スクリプトは Player を起動しない。

## 準備と確認

PowerShell 7、Node.js と依存物を準備した専用作業ツリーを使う。通常版と試験版を含む Player、Stage3D、推定子、送信子、開発用 Electron が停止していることを確認する。スクリプトはそれらを強制終了しない。切り替え開始から確認完了まで対象を起動しない。

~~~powershell
$script = 'experiments/hand-tracking-parity/deploy/switch.ps1'
$run = [guid]::NewGuid().ToString('N')
$pack = '<統合済み製品の D 配下の梱包 ID>'
pwsh.exe -NoProfile -NonInteractive -File $script -Action Prepare -Run $run -Pack $pack
~~~

Prepare は通常版を読み取り、本人専用の外部 D 配下の未使用 ID にのみ書き込む。before に元のアプリ、両定義、共通データ全体とショートカットを複製し、ファイルの内容・相対パス・空フォルダーを照合する。lab で最初の定義置換直後の中断と自動復旧、続いて全置換と手動復旧を再現し、元版と照合する。deployment に切替用のコピーを準備し、出力の Run と Plan を保管する。準備失敗時はその ID で先に進めない。

## 通常版への反映

承認を受け、準備結果の独立検査後にのみ実施する。Plan は準備時の SHA-256 を使う。通常版や設定が変わっていれば、新規 ID で準備からやり直す。

~~~powershell
$digest = '<準備完了時の Plan>'
pwsh.exe -NoProfile -NonInteractive -File $script -Action Apply -Run $run -ExpectedPlan $digest
pwsh.exe -NoProfile -NonInteractive -File $script -Action Check -Run $run -ExpectedPlan $digest
~~~

各コマンドの終了コードを個別に確認する。旧アプリを deployment/retired に移し、両定義をファイル単位で置換、重みを配置し、最後に新しいアプリを公開する。切替後のアプリ・定義・重み、元のバンドルと設定・ショートカットが計画どおりかを照合する。Check は本人の初回起動前に行う。設定は起動後に通常の更新が発生し得る。

## 復旧

途中失敗では自動復旧を試みる。電源断などの場合、または本人が従来版に戻す場合は、同一の Run と Plan を使って以下を実行する。

~~~powershell
pwsh.exe -NoProfile -NonInteractive -File $script -Action Restore -Run $run -ExpectedPlan $digest
~~~

変更対象に未知の内容があれば中断し、直前の保存物と照合してから判断する。新アプリと重みは deployment/returned に移動し、旧定義と旧アプリを戻す。起動後に更新された設定は自動で巻き戻さない。設定の個別復旧が必要な場合に限り、全スロットの停止と最新データの別退避を先に行い、before/settings の該当項目と変更内容を照合する。バックアップと実行記録には私有データが含まれるため、共有・配布しない。
