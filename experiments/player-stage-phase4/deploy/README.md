# Phase 4　通常版の配布準備

Windows x64、Node 24、PowerShell 7。リポジトリ直下で実行する。各コマンドが失敗したら中止する。[現状の保全](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w0-a.md)・[設定の範囲](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w0-b.md)・[OBS の注意点](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w0-c.md)も参照。

## Wave 1　読み取り検査

```powershell
$deploy = 'experiments/player-stage-phase4/deploy'
$runId = '69635e8c-d29c-4169-bec0-e364ec7793db'
$digest = 'e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4'
node --test "$deploy/prepare.test.mjs"
node "$deploy/backup.mjs" --verify $runId $digest
node --permission '--allow-fs-read=*' "$deploy/prepare.mjs" --preflight
```

通常版の送信ヘルパーは Phase 3 修正版、Unity は `apps/player-3d/local/build`。試験用は `experiments/player-stage-phase3/stage/local/player-wL4h9S/win-unpacked/resources` 以下を使う。両版で固定したマニフェストの SHA-256、送信側2ファイルと Unity 130ファイルの全 SHA-256、通常・隔離それぞれのリソース検査を通す。`native/spout2/out/production` は今回の検査で不一致だったので使わない。

OBS は両 INI の選択と内部名、退避済み JSON とのバイト一致、スタジオ無効、現在・番組とも第2、共有 Spout 定義1件、合成モード4などを確認する。試用名から `RiggingLab-Stage-tracking-default` へ `settings.spoutsenders` だけをメモリー上で置換し、全体を再解析して照合する。配置、可視性、両 Browser、Cockpit は維持する。**第3・4・7シーンでは本人が映らなくなる可能性がある。** 使用する場合は適用前に扱いを確認する。

## Wave 2　候補を一度だけ作成して固定

```powershell
$stage = 'experiments/player-stage-phase3/stage'
$helper = 'apps/runtime-player/local/Phase3/versions/device-switch-fix/win-unpacked/resources/spout2'
node "$stage/build-isolated.mjs" --production-helper $helper
# 今回の出力にある candidate-…… の名前だけを $candidateId に設定する。
$candidate = Join-Path "$stage/local" $candidateId
Get-FileHash -Algorithm SHA256 -LiteralPath "$candidate/manifest.json"
# $apply は B が返した apply ディレクトリ。起動前の全データ複製を使用する。
node --permission '--allow-fs-read=*' "$deploy/prepare.mjs" --changes $apply
```

1. 既存の `dist` や試用版を上書きしない。[隔離ビルド](../../player-stage-phase3/stage/build-isolated.mjs)の出力 `local/candidate-*/win-unpacked` と隣の `manifest.json` を一組で保持。候補名、マニフェストの SHA-256、EXE・ASAR・main の SHA-256 を記録する。`registry: production`、実ファイル一覧と `files` の全 SHA-256、両リソースを照合する。以降はこの固定値で選び、最新時刻による自動選択や再ビルドをしない。
2. B の `apply/changes.json` は UTF-8 の `{version:1,files:[{path,before,after}]}`。設定ルート相対の `/` 区切りで、新規だけ `before` が null。ほかは生バイトの小文字 SHA-256。退避と `apply/data` の全ツリーを比較し、登録簿と本人の選択の置換2件、登録簿の v1 控え・本人の配信枠・チャッピーの選択と両出力の新規5件に限定する。台帳の SHA-256 を固定し、内容と再適用は B が照合する。
3. Git 除外の `apps/runtime-player/local/Phase4/deploy/<新規UUID>/` に通常版の作業複製を用意。W0 の `backup` と `restore` は読み取り専用で扱う。別の空き領域で旧配布物・設定・シーンを複製し、通常候補全体、設定7件、選択中シーン1値を反映して照合後、下記の復旧を予行する。通常候補はここで起動しない。
4. C の起動用は同じ新規領域の `inspection/{manifest.json,win-unpacked}`。EXE・ASAR は通常候補と同一で、`resources/{spout2,stage3d}` だけを検査済み隔離版へ替える。通常 Unity と HKCU・LocalLow を共有しないため。台帳はビルドと同形式の `registry: isolated`、`sha256: {exe,asar,main}`、`bundles`、`spout2`、`stage3d`、`files`（各相対パスの SHA-256）と、`productionManifestSha256`、`isolatedManifestSha256` を含む。B の別複製で `test-*` スロット、専用接続先を使う。通常版の実受信とは区別する。

## Wave 3 以降の適用と復旧

ここでの CLI は通常環境に書き込まない。適用・復旧の実装は後続作業。

1. 起動先、稼働、全ロック、両 INI、シーン選択、本人の利用状況を再確認する。通常候補の3D初回起動前に `HKCU\Software\RiggingLab\Stage3D` と `%USERPROFILE%\AppData\LocalLow\RiggingLab\Stage3D` の有無と内容を再確認して別途保全する。W0 退避には含まれない。
2. `--verify` と上記の固定値・全差分の照合を再実行。稼働中、判定不能、未知の差分、参照先の転送、候補の不一致があれば適用しない。通常環境に変化があれば差分を精査し、`backup.mjs --capture` で新規退避・別復元。基準 ID と検査の参照先を更新し、移行と復旧を再検証する。
3. 同一ボリュームの未使用領域に候補を準備し、旧一式を残す。停止を再確認し、設定7件と OBS 1値、最後に配布物全体を反映。途中状態で起動せず、操作ごとの成功を記録する。リンクは維持し、未変更箇所を含めて照合後に同じ入口から起動する。
4. 失敗時は後続起動を止め、停止を確認する。更新後の状態を別に保存し、`backup.mjs --check-backup $runId $digest` に通った同一 ID を使う。旧設定全体、変更した OBS・Unity の範囲、旧配布物全体の順に復元する。無関係な更新や本人の新しい保存内容と競合したら上書きせず中止する。旧版と設定を対で照合し、起動前に `--verify` と別途保全した範囲を再確認する。
