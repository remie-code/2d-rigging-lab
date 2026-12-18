# Wave 4　終了後の再保全

リポジトリ直下で PowerShell 7 を使う。通常ユーザーのデスクトップを照会できる環境で実施する。サンドボックス内の `Get-Process` だけでは通常版の稼働を見落としたため、[停止検査](backup.ps1)では CIM のプロセス一覧も取得し、自己 PID とシステムの PID を確認する。

```powershell
$d = 'experiments/player-stage-phase4/deploy'
pwsh.exe -NoProfile -NonInteractive -File "$d/backup.ps1"
```

出力が **idle のときだけ** 進める。終了コードだけで判定しない。`busy` は稼働中、`unknown` は照会不能、`pin-mismatch` は起動先不一致。該当する場合は通常側を操作しない。`unknown` の場合は既存の退避だけを `backup.mjs --check-backup`、[Unity の CheckBackup](unity.md) で確認できる。`backup.mjs` の `--capture` と `--verify`、Unity の Capture と Verify、適用・復旧の停止検査は判定不能でも中止する。

両方の正常終了後、既存の退避と通常配布・リンク、残留プロセス、スロットロックを照合する。新規保全は [起動後の復旧手順](cutover.md)に従い、以下の順で行う。

```powershell
node "$d/backup.mjs" --capture
# 成功した出力の id と digest を $id と $digest に設定する。
node "$d/backup.mjs" --verify $id $digest
```

各回の失敗時はそこで止め、既存の退避も新規の作業領域も残す。新規保全は旧版の復旧基準と別に管理する。通常 Unity の HKCU と LocalLow はこのコマンドの対象外。起動後のログや設定を含む状態に対して、空の LocalLow を前提にした Unity の Capture は使わない。
