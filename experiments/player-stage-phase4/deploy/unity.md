# Wave 3　通常版 Unity の起動前保全

Windows x64 の同一ユーザー、PowerShell 7 でリポジトリ直下から実行する。[配布手順](README.md)の W0 退避とは別に扱う。対象は `HKCU\Software\RiggingLab\Stage3D` と `%USERPROFILE%\AppData\LocalLow\RiggingLab\Stage3D` に限る。隔離版や親の RiggingLab 全体には適用しない。

今回の起動前保全は次の固定値で検査する。終了コードが 0 以外なら作業を止める。HKCU の読み取りを制限する環境では通常ユーザーの対象キーを読める実行環境が必要。

```powershell
$scriptPath = 'experiments/player-stage-phase4/deploy/unity.ps1'
$runId = '6792f524-ce43-486a-946a-a91402439a29'
$digest = '3ea0bd565896f160d41907b7fa1669c645719559a9dfb50951fa6d4abc0016a2'
pwsh.exe -NoProfile -NonInteractive -File experiments/player-stage-phase4/deploy/unity.test.ps1
pwsh.exe -NoProfile -NonInteractive -File $scriptPath -Mode CheckBackup -Id $runId -Digest $digest
pwsh.exe -NoProfile -NonInteractive -File $scriptPath -Mode Verify -Id $runId -Digest $digest
```

- `CheckBackup` は Git 除外の `apps/runtime-player/local/Phase4/deploy/<ID>/unity/` 内の `Stage3D.json` の SHA-256 と空の `LocalLow/`、他の項目がないことを検査する。
- `Verify` は加えてタスクバーの起動先、停止状態、通常側の値・型・キー構成・空ディレクトリを照合する。通常版の起動後に値やログが増えた場合は差分として検出する。
- 取り直しが必要な場合だけ `-Mode Capture` を ID・ダイジェストなしで実行する。新規 UUID へ書き、前後の照合が成功した出力だけを使う。子キー 0、DWord 14 値、Binary 2 値、既存の空ディレクトリという確認済み構成を外れた場合は停止する。その場合は新しい内容を精査し、保全対象を見直す。

## 復旧する場合

このスクリプトは通常側に書き込まない。以下は復旧が必要になったときの手順で、通常側への復元は未実施。

1. [配布手順](README.md)に従い関連アプリを停止し、更新後の対象キー全体と LocalLow 対象ディレクトリ全体を別の場所へ保全する。本人の更新や由来不明な差分があれば上書きしない。旧設定を戻し、変更した OBS・Unity を戻す段階で上記の `CheckBackup` を実行する。
2. `Stage3D.json` は UTF-8 の JSON。`values` の各 `name` に対して `kind` が `DWord` なら `value` を符号付き 32 ビット整数に戻し、`Binary` なら Base64 からバイト列へ戻す。同じ型を明示して同じ名前で対象キーに復元する。起動後の追加値・子キーは今回の起動に由来することを確認し、別保全した分だけを対象から外す。元の子キーは 0 件。
3. LocalLow は対象の Stage3D ディレクトリ自体があり、中身は空だった。追加ログなどの由来を確認し、別保全後に対象を空のディレクトリに戻す。上位や同階層には触れない。
4. 旧配布を戻し、起動前に上記の `Verify` と W0 の `backup.mjs --verify` を通す。対象は値・型と内容、ディレクトリ構成であり、ACL やタイムスタンプの復元は含まない。
