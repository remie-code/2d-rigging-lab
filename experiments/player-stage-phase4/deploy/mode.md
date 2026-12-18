# Wave 4　OBS 合成モードの追加変更と復旧

本人の条件は、C が実プラグインで 2D・3D の白背景と黒背景の全組合せで明確な改善を確認すること。予行・事前検査だけでは判断できない。適用の指示があるまで通常設定は変更しない。

リポジトリ直下、Windows、PowerShell 7、Node 24。今回の予行に対する読み取り検査は次のとおり。CIM が通常のデスクトップと System を参照できる環境で実行する。

```powershell
$tool = 'experiments/player-stage-phase4/deploy/mode.mjs'
$id = '243f6553-204d-421c-b4bc-ccfcd8671fb9'
$digest = 'bc05c77cc9ff1650c00dbfa0261464851286eb650b8c71cc4c595cd0bd11524a'
node --test experiments/player-stage-phase4/deploy/mode.test.mjs
node $tool --preflight $id $digest
```

1. `--rehearse` は毎回別 ID を発行し、[W3](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w3-a.md) の退避と両 INI の選択から再構成した通常版 JSON、保存シーン全体の固定 SHA-256 を照合する。別複製を 4→3→4 と置換し、Git 除外の `apps/runtime-player/local/Phase4/deploy/<ID>/` に復旧済みの `copy`、モード3の `candidate`、両 INI と前後のハッシュを含む `proof.json` を残す。
2. 条件を満たし指示を受けた場合だけ `node $tool --apply $id $digest`。OBS の停止を確認し、選択中の共有 Spout2 の `compositemode` 1バイトのみを 4→3 に変更する。通常送信名、全配置・可視性、Browser は維持。置換前の原本は `held` に残す。`node $tool --verify $id $digest` で再照合する。
3. **W3 を取り消す場合も、先に W4 の追加変更を戻す。** OBS 停止後、保存内容が適用直後と一致する場合のみ `node $tool --restore $id $digest` で `held` のモード4に復帰し、モード3を `retired` に保全する。続いて必要な範囲だけ [W3 の手順](cutover.md) で戻す。
4. 稼働中、CIM の確認不能、選択や保存内容の変化、退避済みファイルとの競合は停止条件。自動で OBS を閉じない。再保存などの差分がある場合は現状と退避を別々に保全し、無関係な更新を保持して戻せる範囲を確認する。
