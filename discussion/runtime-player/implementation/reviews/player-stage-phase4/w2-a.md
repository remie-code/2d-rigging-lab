# Wave 2 A　通常候補と復旧予行の独立照合

[計画](../../orchestration/player-stage-phase4-plan.md)・[移行の合意](../../../architecture/stage-phase4-decisions.md)・[Wave 1 の照合基準](w1-a.md)・[配布手順](../../../../../experiments/player-stage-phase4/deploy/README.md)

**判定　Wave 2 A 合格（レビュー 1 回、修正 0 回）**。通常候補と設定の固定、隔離した作業領域での適用・復旧が対象。レビューでは合成試験と保存済み証拠の読み取りだけを行った。起動・切替・再開の結果は C の検証で扱う。

## 固定した候補と検査用複製

| 対象 | 識別子 | `manifest.json` の SHA-256 |
|---|---|---|
| 通常候補 | `candidate-2vGd1K` | `ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d` |
| 隔離用リソースの取得元 | `player-wL4h9S` | `d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65` |
| C の検査用複製 | `239d53a8-26f8-406c-b5e6-018f2ab05546/inspection` | `7df312b5d79add69e15e97b6cf33150bf50fd670070297feda5fab519ae41833` |

先頭 2 件は `experiments/player-stage-phase3/stage/local/`、検査用複製と予行は `apps/runtime-player/local/Phase4/deploy/` 以下。通常候補のマニフェストは Phase 3 修正版と同一ハッシュ。今回の参照先は上記の通常候補に固定した。

[複製処理](../../../../../experiments/player-stage-phase4/deploy/inspection.mjs)と別の手順で両版の展開先を再帰列挙し、各 206 ファイル・20 ディレクトリを確認した。全ファイルの相対パスと SHA-256 は各マニフェストと一致。異なるのは送信 EXE と Unity 6 件（管理 DLL 2 件、StageSpout.dll、app.info、boot.config、globalgamemanagers）のみ。検査用の両リソースは全件が隔離用の取得元と一致した。

ASAR ヘッダーから各ファイルの位置とサイズを直接読み、両版とも `out/` 以下 **14/14 件** の実バイトの SHA-256 が通常候補のビルド出力・マニフェストと一致した。エントリーポイントは `./out/main/main.js`。

| 共通ファイル | SHA-256 |
|---|---|
| `Runtime Player.exe` | `a21a3c9cacdaf0efe242e61bcf961e57a985a2f26cf956a7e8651e2f2e77fdc7` |
| `resources/app.asar` | `6524fa0a764788d75bf9a589b7d5e09baf8749cfd834f7fd0a9f7c0c0ca407e0` |
| ASAR 内 `out/main/main.js` | `3385624611d6f0aeb38b7795e5d82711bff07545a51cd873135ddc1c0a45e8fb` |

## 適用と復旧の実証跡

[予行処理](../../../../../experiments/player-stage-phase4/deploy/rehearsal.mjs)の実行 ID は `bb565c03-2e22-4d0c-a75c-86f4756530d9`。`complete.json` の SHA-256 は `f490bb76d3143b01d317312459e939a72662f0b0fe2766dcbb8d552f767363aa`。元は [Wave 0 の退避](w0-a.md)。B の `apps/runtime-player/local/Phase4/migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply/changes.json` は SHA-256 が `90cfd2588cd00381f97d0c7072c0f5d96e4fe8900ea24315b8e904eadc6de4a0` で、証跡・実装の固定値と一致した。

| 範囲 | 旧版・復旧後のファイル数 | 適用時のファイル数 | 適用時のツリー SHA-256 |
|---|---:|---:|---|
| 設定 | 2,434 | 2,439 | `63318b98ef5048622c7cdc9711bf77b4a79972eb419d0eb6b2be3aa53a260047` |
| OBS シーン | 3 | 3 | `112a6c243c49d01d91904ddfc790221fc081174697683d8751511d1ca7aaf9d6` |
| 配布 | 76 | 206 | `eae8723539de2c2f1617f341a91084baa9512b14e959ae9f05cf1f4b0fda09b0` |
| 起動リンク | 1 | 1 | `22414415c34b5dacf3d281ea315d82e0770f883e6ea3864c2afbace1fd1a7a8a` |

1. `applied/data` と B の `apply/data`、`applied/win-unpacked` と通常候補が、それぞれ全パス・サイズ・SHA-256 で一致。旧設定からの差分を独立に抽出して台帳と突合した。置換は登録簿と本人の選択、新規は v1 控え、本人の配信枠、チャッピーの選択と両出力。全 7 件で変更前後のハッシュが一致し、控えは旧登録簿そのもの。既存ディレクトリの欠落なし。
2. `applied/scenes` に保持されたのは選択中の 1 件。旧 JSON で試用名を通常名へ一度置換した結果と全バイトが一致し、再解析でも `settings.spoutsenders` 1 値（+4 バイト）だけの差だった。残る 2 件とリンクは `work` のまま。この組合せで適用時の **2,649 ファイル・142 ディレクトリ** を再構成し、Wave 0 と同じ集約方法で `installed.json` と `complete.json` の適用後の値に照合した。
3. `journal` は設定、選択中シーン、配布の順に各退避・設置、その後同じ順に各更新版保管・旧版復帰の計 12 件。各操作の対象・順序・ハッシュが一致した。`held` と `next` にファイルは残っていない。`work` は **2,514 ファイル・122 ディレクトリ** 全件が旧一式と一致し、`recovered.json`、`complete.json` の適用前の値、Wave 0 の 4 範囲の集約値とも一致した。

## 試験と再現

Windows x64、Node.js 24.19.0。リポジトリ直下で合成試験 **13/13 合格**。[複製の 4 件](../../../../../experiments/player-stage-phase4/deploy/inspection.test.mjs)は差し替え範囲、通常・隔離の取り違え、欠落・余分・改変、台帳不整合を確認。[予行の 9 件](../../../../../experiments/player-stage-phase4/deploy/rehearsal.test.mjs)は正常往復、退避・設置直後の各 3 地点での例外、事前の変化、途中の競合を確認した。以下の読み取り検査もすべて成功した。

```powershell
$d = 'experiments/player-stage-phase4/deploy'
node --test "$d/inspection.test.mjs" "$d/rehearsal.test.mjs"
node --permission '--allow-fs-read=*' "$d/inspection.mjs" --verify 239d53a8-26f8-406c-b5e6-018f2ab05546 7df312b5d79add69e15e97b6cf33150bf50fd670070297feda5fab519ae41833
node --permission '--allow-fs-read=*' "$d/prepare.mjs" --changes apps/runtime-player/local/Phase4/migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply
node --permission '--allow-fs-read=*' "$d/backup.mjs" --check-backup 69635e8c-d29c-4169-bec0-e364ec7793db e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4
```

実装担当は `node experiments/player-stage-phase4/deploy/rehearsal.mjs --run` で新規領域に予行を作成し、前後の別コマンドで通常側を含む `backup.mjs --verify` が成功したと報告した。独立レビューは保存済み予行の再集計と退避側の検査まで。C の起動検査中は `--verify` が隔離プロセスも拾って `busy` と判定しうる。その場合、通常側の再確認は終了後に行う。

## 裁量と Wave 3 への注意

検査用複製と復旧予行には別の UUID を割り当てた。固定した候補と照合でき、C の起動と作業領域を分離できる。Wave 2 A の修正要求はない。

- 通常側に適用する直前に稼働、ロック、リンク、両 INI、シーン選択、固定した候補・台帳、保全時からの変化を再確認する。差異があれば再保全・再検証する。第 3・4・7 シーンを使う場合は[本人の表示への影響](w0-c.md)を適用前に確認する。
- 通常用 Unity の HKCU と LocalLow は別途保全する。実際の各対象と同一ボリュームに作業先を用意し、設定、OBS、配布の順で反映する。競合時は旧版と更新後を両方保持して上書きを中止する。復旧時は旧設定、変更した OBS・Unity、旧配布を戻し、起動前に照合する。
- 今回の例外試験はプロセス内で復旧処理を実行できる条件に限る。強制終了・電源断からの自動再開は対象外。中断時は操作記録と残った実ファイルを照合してから復旧する。
