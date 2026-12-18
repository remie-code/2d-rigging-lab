# Phase 5　配布の切り替えと復旧

Windows、Node 24、PowerShell 7。リポジトリ直下から実行する。[実装](release.mjs)は配布フォルダーだけを同じドライブ上で移す。Playerの起動や設定の変換は行わない。旧名簿と選択の移行は更新後のPlayerが初回起動時に行う。

## 合成試験

~~~powershell
node --test experiments/player-stage-phase5/release/release.test.mjs
~~~

[合成試験](release.test.mjs)は `apps/runtime-player/local/Phase5/screens/synthetic-*/` の新規領域に小さな架空の配布、設定、シーン、リンクを作る。実行ファイルや実際のショートカットは使わず、稼働照会の結果だけを模擬する。退避と別復元、適用と復旧、移動直後の例外、記録前の中断、ロックや内容の変更での停止を検査する。

## W5の事前確認と適用

1. [候補の検査](../deploy/inspection.mjs)・[入力台帳](../deploy/sources.mjs)の照合を済ませる。`reviewed` の候補名と通常用manifestのSHA-256が承認された版と一致することを確認する。対象は `experiments/player-stage-phase3/stage/local/candidate-*/win-unpacked`。検査用ビルドは使えない。
2. Player、Electron、Stage3D、送信機、OBSが終了している時間に行う。本人のプロセスを強制終了しない。[稼働照会](../../player-stage-phase4/deploy/backup.ps1)が不明、リンク先や引数が想定外、使用中のスロットあり、保存先の転送・競合などは停止条件。別作業の並行実行は避ける。
3. W5で改めて `--prepare` を実行する。古い作業記録を使い回さない。

~~~powershell
$script = 'experiments/player-stage-phase5/release/release.mjs'
$proof = node $script --prepare | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$proof.verified) { throw '退避と予行に失敗' }
$proof
~~~

`apps/runtime-player/local/Phase5/release/<id>/` に、[既存の退避・照合](../../player-stage-phase4/deploy/backup.mjs)で `snapshot/backup` と `snapshot/restore` の2組を作る。配布、Playerデータ、OBSシーン、タスクバーの対象リンクが元と一致した後、別の `rehearsal` で旧配布の複製を新版に切り替え、元に戻す。通過した新版そのものを `next` に置く。出力の `id` と `ready` は作業記録へ残す。後者は `ready.json` のSHA-256で、退避内容と候補を識別する。

4. 適用直前に再度、出力したIDとハッシュを確認する。次の2コマンドは配布更新の指示を受けた場合に限る。照合が完了するまで起動しない。

~~~powershell
node $script --apply $proof.id $proof.ready
if ($LASTEXITCODE -ne 0) { throw '切り替え中断。退避と現状を確認' }
node $script --verify $proof.id $proof.ready
if ($LASTEXITCODE -ne 0) { throw '更新後の照合に失敗' }
~~~

適用時には通常用manifestと全ファイル、準備済みの新版、最新の通常配布、各退避を再検査する。設定・シーン・リンク、スロットの所有者と稼働を各移動前に再確認する。旧配布は `held` に保持し、`next` を `apps/runtime-player/dist/win-unpacked` に移す。旧版も退避も削除しない。`started.json` がある作業IDでは再適用しない。

## 復旧

- 中断後は起動せず旧・新両方を残す。`hold.json`、`install.json`、`verified.json`、`restored.json` を確認する。移動と記録の間で止まることがあるため、実体とハッシュで判定する。
- 途中の例外では既知の状態で、稼働なし・設定不変を確認できる場合だけ自動で戻す。電源断などで旧版が `held` にあり配布先が空の場合も、残っている新版が `next` または `retired` にあれば復旧できる。
- 初回起動前に切り戻すと決まった場合だけ、同じ記録から `node $script --restore $proof.id $proof.ready` を実行する。現在の新版を `retired` に移し、`held` の旧配布を戻して退避と照合する。起動後などで設定・シーン・リンク・配布に変化があると停止する。新しい状態を別途退避し、移行による変更と本人の作業を照合して復旧方法を決める。旧データを一括で上書きしない。
- **通常の配布先が存在しないまま停止した場合だけ**、旧版のみの復帰を検討する。本人のアプリが稼働中、または稼働を確認できない場合は一切移動しない。停止後もリンク先・引数・作業ディレクトリやリンクの内容が退避時と異なる、所有者不明のロックがある、`held` のハッシュが元の配布と異なる、配布先がすでに存在する場合は中止する。適用開始済みで `next` と `retired` のどちらか一方が残り、最新設定やシーンに変更があって通常の復旧ができない場合に、`node $script --recover-gap $proof.id $proof.ready` で退避と別復元を照合してから旧配布だけを空き先に戻す。設定・シーン・リンクは編集しない。結果は `gap-recovered.json` に記録する。
