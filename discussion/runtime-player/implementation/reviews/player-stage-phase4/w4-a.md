# Wave 4 A　停止判定と復旧手段の独立照合

[計画](../../orchestration/player-stage-phase4-plan.md)・[通常版への適用](w3-a.md)・[終了後の再保全](../../../../../experiments/player-stage-phase4/deploy/postflight.md)・[合成モードの変更と復旧](../../../../../experiments/player-stage-phase4/deploy/mode.md)

**判定　Wave 4 A 合格（監視判定とチャネル判定の修正後）**。再起動した二人の通常版は本人の希望に従ってそのまま引き渡す。最終終了と終了後の新規退避、通常環境への復元は実施していない。

## 事前の停止判定と合成試験

[稼働判定](../../../../../experiments/player-stage-phase4/deploy/backup.ps1)は Get-Process に加えて Win32_Process を CIM で読み、現在の PowerShell と System の PID を照合する。両 Player 稼働中、サンドボックスでは `unknown`、通常のプロセス一覧を参照できる承認済みの再検査では `busy` になった。どちらも保全処理は停止する。[OBS 専用の検査](../../../../../experiments/player-stage-phase4/deploy/mode.mjs)も照会制限下で拒否し、承認済みの `--preflight` は OBS 0 件で成功した。

Windows x64、Node.js 24.19.0、PowerShell 7。[退避の合成試験](../../../../../experiments/player-stage-phase4/deploy/backup.test.mjs)は junction を作れる環境で 6/6。[合成モードの試験](../../../../../experiments/player-stage-phase4/deploy/mode.test.mjs)は 3/3。BOM・改行や他の値の保持、不正・曖昧な入力の拒否、Windows での置換と復旧、既存退避と競合の保護を確認した。

## OBS の変更前の証拠

条件は C が実プラグインで 2D と 3D、それぞれ白背景と黒背景の全 4 条件で明確な改善を確認すること。以下は変更範囲と復旧性の検証。

- Git 除外の `apps/runtime-player/local/Phase4/deploy/243f6553-204d-421c-b4bc-ccfcd8671fb9/` の `proof.json` は SHA-256 が `bc05c77cc9ff1650c00dbfa0261464851286eb650b8c71cc4c595cd0bd11524a`。両 INI の全バイトのハッシュ、選択先、コレクション内部名が一致した。
- 独立に再計算したシーン 3 件の集約値は Wave 3 の起動前と一致。別複製の往復後の `copy` は通常側、Wave 2 の適用候補、Wave 3 の退避から受信名だけを変更した結果のいずれとも一致した。
- `candidate` との差は 1 バイト（0x34 → 0x33）。JSON として比較しても共有 Spout2 定義の `compositemode` 4 → 3 のみ。通常送信名、配置・表示、全 Browser 定義 10 件は不変。変更後のシーン全体の予測 SHA-256 は `b4c553c629f81d75e0922118cdbf11a2918228ae836c598eb5abdd9d245ca50c`。

## 反映後の確認

C から実プラグインで初回 2D・3D・復帰後 2D の各白黒背景でモード 4 より改善し、モード 3 で比較差がゼロになったとの独立集計結果を受領し、担当者が通常側に適用した。A は `mode.mjs --verify` と別の手順で再照合した。通常側のシーン 3 件の集約値は予測値と完全一致。通常側と退避した `held` の差も 1 バイトのみで、`held` と予行の `copy` は一致した。取り消す場合は OBS を停止して内容の競合がないことを確認し、Wave 3 の変更を戻す前に Wave 4 のモードだけを戻す。

## 切替と起動検査の修正

[起動検査](../../../../../experiments/player-stage-phase4/deploy/launch.ps1)の初版は 3D の監視ヘルパーも送信側に数えて拒否した。[3D の管理](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.ts)と[監視処理](../../../../../apps/runtime-player/src/main/outputs/spout2/spout2-inspect.ts)を照合した。3D では Unity が送信し、ヘルパーは `inspect-live` で通常名の状態を確認する。修正版では通常配布のパス、本人の親 PID、ヘルパーの引数を検査し、2D では `send`、3D では Unity と `inspect-live` を区別する。[合成試験](../../../../../experiments/player-stage-phase4/deploy/launch.test.ps1)を再実行し、正常 6 件と拒否 14 件の **20/20** が成功した。

起動担当が記録した実機 UTC では、本人 PID 6040、チャッピー PID 37308 のまま、14:24:14.620 に 3D へ切り替え、14:24:25.324 に Requested・On Stage・Last saved が 3D と一致した。Unity は 35664、監視は 54268。14:26:35.458 に 2D に戻し、14:26:40.573 に 2D 送信 24844 のみとなった。14:27:52.349 に本人、14:28:30.619 にチャッピーが順に正常終了した。これらは操作・確認時刻であり、切替中の表示空白時間は示さない。

## 再起動と引き渡し

担当者は同じリンクからチャッピー、本人の順で再起動した。再起動後に CIM と両既定スロットのロックを独立に照合し、UTC 14:29:40.7486050 のチャッピー PID 4568、14:30:42.9173940 の本人 PID 13148 と、各実行先・役割のみの引数・所有者が一致した。役割選択画面は両方終了済み。2D 送信 PID 47008 は本人の子で、通常名と 1080×1280 の引数を確認した。

担当者の画面確認では両者の Requested・On Stage・Last saved が 2D。本人は入力待ち。チャッピーのチャネルは初期 Closed から明示的に Open にした。本人起動前の最初の単一 Listen 検査は不一致で停止した。直後の確認、再検査、本人起動後はチャッピーのループバック待受 1 件で未接続だった。初回の状態記録がなく原因は不明。担当者は双方がループバックの TimeWait を別集計し、Listen 必須・使用中拒否の条件を維持したと報告した。最新版の合成試験は独立再実行で正常 8 件・拒否 18 件の **26/26** が成功した。初回不一致を TimeWait と断定しない。

## 再現と残課題

リポジトリ直下で実行した合成試験と適用後の読み取り照合は次のとおり。

```powershell
$d = 'experiments/player-stage-phase4/deploy'
node --test "$d/backup.test.mjs" "$d/mode.test.mjs"
pwsh.exe -NoProfile -NonInteractive -File "$d/launch.test.ps1"
node "$d/mode.mjs" --verify 243f6553-204d-421c-b4bc-ccfcd8671fb9 bc05c77cc9ff1650c00dbfa0261464851286eb650b8c71cc4c595cd0bd11524a
```

引き渡し時は両者が稼働中。停止を要する再保全と復旧は行わない。復旧が必要になった時点で本人の更新を保護し、[起動後の手順](../../../../../experiments/player-stage-phase4/deploy/cutover.md)と [Unity の保全範囲](../../../../../experiments/player-stage-phase4/deploy/unity.md)を確認する。本人の実入力や 3D の正面合わせ、接続の継続、配信画面の見え方はこの起動判定には含めない。
