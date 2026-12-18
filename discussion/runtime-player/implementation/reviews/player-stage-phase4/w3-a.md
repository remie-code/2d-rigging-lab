# Wave 3 A　通常版への適用と起動確認

[計画](../../orchestration/player-stage-phase4-plan.md)・[合意](../../../architecture/stage-phase4-decisions.md)・[旧版の退避](w0-a.md)・[通常候補と復旧予行](w2-a.md)

**判定　Wave 3 A 合格（独立レビュー 1 回、修正要求 0 件）**。通常環境への反映直後に全件を照合し、同じ起動先で本人とチャッピーの両方が通常スロットを使って動作中であることを確認した。実装担当が反映と起動を実施し、レビュー側は合成試験と読み取り照合を行った。

## 適用前の独立照合

[Unity の保全処理](../../../../../experiments/player-stage-phase4/deploy/unity.ps1)と[復旧手順](../../../../../experiments/player-stage-phase4/deploy/unity.md)を確認した。通常用 Stage3D の退避 ID は `6792f524-ce43-486a-946a-a91402439a29`、`unity/Stage3D.json` の SHA-256 は `3ea0bd565896f160d41907b7fa1669c645719559a9dfb50951fa6d4abc0016a2`。Git 除外、退避のみの照合、誤った SHA-256 の拒否を確認した。サンドボックス内では HKCU の照合に失敗。承認済みの読み取りで Verify と独立のレジストリ検査を実施した。HKCU の対象キーは子キー 0、DWord 14 値と Binary 2 値。全値の名前・型・符号付き 32 ビット整数または Base64 復号後のバイト列が一致。LocalLow の通常用 Stage3D ディレクトリと退避先はともに存在し、中身は空だった。

[適用処理](../../../../../experiments/player-stage-phase4/deploy/cutover.mjs)は照合済み Wave 2 予行の `complete.json` を固定し、Wave 0 の保全一式と通常側、起動先と稼働、B の移行台帳、通常候補、選択中の OBS シーンを確認する。独立に実行した `--preflight` は設定 7 件、OBS 1 値、配布 206 件で成功。新規の 2 ディレクトリのうちチャッピーの出力 2 件を一括で移すため、設定の操作単位は 6。対象を同一ボリューム上で準備して再照合し、旧版を残して設定、OBS、配布の順で入れ替える。

[起動検査](../../../../../experiments/player-stage-phase4/deploy/launch.ps1)ではリンクのハッシュと引数・対象・作業先、EXE と ASAR を確認してから OpenPartner / OpenTracking のみで起動する。[役割選択後の再起動](../../../../../apps/runtime-player/src/main/role-composition/role-selection-stub.ts)の引数、ロック所有者、PID と作成時刻、送信プロセスの親と実行先を検査する。

### 試験と再現

以下は実装担当と別に再実行した。Node.js 24.19.0、PowerShell 7、Windows x64。

```powershell
$d = 'experiments/player-stage-phase4/deploy'
pwsh.exe -NoProfile -NonInteractive -File "$d/unity.test.ps1"
pwsh.exe -NoProfile -NonInteractive -File "$d/launch.test.ps1"
node --test "$d/cutover.test.mjs"
```

- [Unity](../../../../../experiments/player-stage-phase4/deploy/unity.test.ps1) は型の往復と差分検知、5 種の不正入力拒否に合格。
- [適用](../../../../../experiments/player-stage-phase4/deploy/cutover.test.mjs) はロック検査追加後 **7/7**。所有者不在・稼働中・不明の識別と、一時ディレクトリでの Windows の置換・新規追加・配布の入れ替え、配布退避直後と設置直後の例外、事前破損、稼働再開、競合の保持を確認。
- [起動](../../../../../experiments/player-stage-phase4/deploy/launch.test.ps1) は正常 6 件・拒否 10 件の **16/16**。合成したプロセスとロック情報を用いた。

起動前の Unity 検査は[専用手順](../../../../../experiments/player-stage-phase4/deploy/unity.md)の `CheckBackup` と `Verify`、適用前は `node "$d/cutover.mjs" --preflight` を使った。通常環境の変更後は基準が異なるため、適用前検査の再実行は事後証明にならない。

## 通常環境への反映直後

Git 除外の `apps/runtime-player/local/Phase4/deploy/d97da791-6503-4628-80c2-6e25400ebde0/` を確認した。`ready.json` の SHA-256 は `4e1489f01d1058e5991a0143a8d2cdecfbc3b6d7d531db10cd913c2e32022e47`、`installed.json` は `65532df87e4ce1017ab5442298166028bcc5fbed22512133cd788debdf561850`。両方とも [Wave 2 の予行](w2-a.md)の固定値を参照していた。

起動前に通常側の実ファイルを別の読み取り専用処理で再帰列挙し、空ディレクトリも含めて Wave 0 の方法で集約した。**2,649 ファイル・142 ディレクトリ**で、すべて Wave 2 の適用時の集約値と一致した。

| 通常側 | ファイル | ディレクトリ | 確認結果 |
|---|---:|---:|---|
| 設定 | 2,439 | 122 | 置換 2 件、新規 5 件を含む全体が B の起動前候補と一致 |
| OBS シーン | 3 | 0 | 共有 Spout2 の受信名 1 値だけを更新した予行結果と一致 |
| 配布 | 206 | 20 | 通常候補と一致 |
| タスクバーのリンク | 1 | 0 | 旧版から不変 |

操作記録 9 件を時刻順に並べ、設定 6 操作、OBS 1 操作、旧配布の退避と新配布の設置の順を確認した。各記録の変更前後のハッシュを実体と照合した。`held` にある登録簿、本人の選択、選択中の OBS シーン、旧配布全体は Wave 0 の退避と一致した。`next` と `retired` は空だった。

## タスクバーの起動先と通常スロット

実装担当は通常側の起動前照合 `cutover.mjs --verify` に成功し、検査済みのタスクバーの `.lnk` を 2 回起動した。各回とも選択画面から役割を選び、チャッピー、本人の順で再起動した。下表は 2026-12-18 の実機 UTC。選択画面の記録は実装担当から受領した。

| 役割 | 選択画面の起動時刻と PID | 選択後の起動時刻と PID |
|---|---|---|
| チャッピー | 13:59:29.8639120 / 32740 | 13:59:55.0614390 / 37308 |
| 本人 | 14:00:33.3527270 / 11320 | 14:00:40.6311210 / 6040 |

独立に CIM と両既定スロットの `slot.lock` を読み取った。サンドボックス内の照会は制限されたため、承認済みの読み取りで照合した。両者とも選択後の PID と開始時刻が表に一致し、通常の EXE、役割だけの引数、対応するロックの所有者と役割を確認した。選択画面のプロセスは両方とも終了しており、残る Player 子プロセスの親と実行先も一致。本人の 2D 送信ヘルパーは PID 49796 で、親は 6040、実行先は通常配布の `resources/spout2/spout2-sender.exe` だった。

担当者の画面確認では両者とも Requested・On Stage・Last saved が 2D。本人は入力待ちで未接続。チャッピーの制御チャネルは本人起動前後ともチャッピーのプロセスによるループバック待受 1 件で、クライアント接続はなかった。この段階では本人の実入力、OBS 受信、Cockpit 接続の継続、3D の切替・正面合わせを確認していない。

## 裁量と復旧時の注意

[適用・復旧の手順](../../../../../experiments/player-stage-phase4/deploy/cutover.md)に従い、起動後にキャッシュや設定などが変われば `--restore` の対象から外れる。停止後に現状を別途保全し、旧版、予行、現在の差分から本人の更新を分離してから、旧設定、必要な OBS・Unity、旧配布の順で戻す。未確認の変更が混ざれば中止する。Unity の通常側への書き戻しと実稼働後の復旧は未実施。
