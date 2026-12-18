# Wave 3　適用と復旧の運用メモ

[通常候補と設定の基準](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w2-a.md)・[OBS の変更範囲](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w0-c.md)を参照する。Windows x64、PowerShell 7、Node 24。以下はリポジトリ直下から実行する。

## 適用前

```powershell
$d = 'experiments/player-stage-phase4/deploy'
node --test "$d/cutover.test.mjs"
node "$d/cutover.mjs" --preflight
& .\experiments\player-stage-phase4\verify\processes.ps1
```

全件成功、関連プロセスと確認不能件数がゼロ、通常 Unity の HKCU・LocalLow を別途保全済み、移行先と OBS 対象を確認済みの状態で適用する。本人のアプリは終了させない。第3・4・7シーンの配置・可視性は変更しない。

適用時だけ `node "$d/cutover.mjs" --apply` を実行する。表示された UUID を `$id` として控え、起動前に `node "$d/cutover.mjs" --verify $id` を実行する。成功までは起動しない。タスクバーのリンクはそのまま使う。

## 操作記録と起動前の復旧

`apps/runtime-player/local/Phase4/deploy/<UUID>/` に対象を準備し、通常環境が W0 退避と一致することを再確認する。設定7件のうち、登録簿と本人の選択を置換し、v1 控えと配信枠、チャッピーの選択・両出力を新規に追加する。未作成の親2ディレクトリは各々まとめて移す。OBS は選択中 JSON の受信名1値を変更。配布一式を最後に入れ替える。

- `ready.json` は準備完了、`next` は未適用分、`held` は退避した元のファイルと配布一式、`journal` は操作ごとのハッシュ記録。完了は `installed.json`、復旧した場合は `restored.json` と更新版を保管した `retired` を確認する。起動リンクや未変更設定の旧状態は W0 退避にある。
- 途中例外では、稼働・ロックと各対象が既知の状態なら設定、OBS、配布の順に戻す。通常環境に変更がない段階の失敗は起動せず原因を確認する。処理強制終了時は記録が実ファイルより遅れることがある。退避元と移動先の実体、W0・W2 のハッシュ、最後の記録を突き合わせる。
- 停止を確認した上で、適用を取り消すときだけ `node "$d/cutover.mjs" --restore $id` を使う。既存ファイルを `held` から戻し、新規分を `retired` に分離する。復旧済みの対象は触らない。不明な内容や他の編集があれば両方を残して中止する。復旧後は W0 の通常環境照合まで行う。

## 起動後に復旧が必要な場合

1. 本人の作業を優先し、停止後に現状を新規 ID で保全する。`node "$d/backup.mjs" --capture` は退避と別復元を検証する。W0 の証拠と今回の `held` は維持する。通常 Unity の変更後の状態も別途保全する。
2. キャッシュ、ウィンドウ、選択 JSON の改行、OBS が再保存した内容などで W2 とのバイト一致が崩れた場合、適用完了直後向けの `--verify` と `--restore` は停止する。検査を外して続行しない。W0・W2・現在の三者を比較し、起動で生じた変化、本人が追加した保存内容、今回の移行に起因する変更を分ける。
3. 別複製で設定7件と OBS 受信名だけを戻す差分を作り、未対象の変更を維持する。本人の新しい保存内容と衝突した場合、内容の消失や未合意の変更が伴う場合は両版を保管して本人に確認する。差分を別途検証してから旧設定、OBS と必要な Unity 範囲、旧配布の順で復旧し、起動前に意図した残差も含めて照合する。旧配布だけの先行起動は禁止する。
