# Wave 2 B　隔離した移行候補と保存設定の独立照合

**Wave 2 B は合格。** 移行候補と、基本試験・録測試験の終了後の保存内容が[計画](../../orchestration/player-stage-phase4-plan.md)と[合意](../../../architecture/stage-phase4-decisions.md)に一致した。[W0 の退避](w0-a.md)と [W0 B](w0-b.md) の対応表から検証した。独立レビューでは候補の再生成、通常設定の変更、アプリ起動は行っていない。

## 引き渡し

実行 ID は `8abf9efe-cfa3-49eb-b2ea-d90dd3569041`。Git 除外領域に置いた同一実行の 2 種類の複製を確認した。

| 対象 | 照合した SHA-256 |
|---|---|
| A 用 `apply/changes.json` の全バイト | `90cfd2588cd00381f97d0c7072c0f5d96e4fe8900ea24315b8e904eadc6de4a0` |
| C 用 `probe/data` の相対名・ファイルハッシュ一覧 | `b5ad286a45e6cb00decb880f5969c7882b290888cea82df56533583420c0a603` |

- [A の検査](../../../../../experiments/player-stage-phase4/deploy/prepare.mjs)と別に全件を列挙し、退避時の集計値、変更台帳、各 SHA-256 を照合。ファイルは 2,434 → 2,439、ディレクトリは 120 → 122。登録簿と本人の選択文書を置換。元の登録簿とバイト一致する控え、本人の配信枠、チャッピーの選択文書と両出力を新設した。削除なし。既存 2,432 件は接続設定 3 件を含めて不変。
- [C の許可範囲](../../../../../experiments/player-stage-phase4/verify/runtime/guard.mjs)に合う全 108 件だけが候補とバイト一致。チャッピーの通常動作 19、発話 15、発話の保管分 47 を含む。接続設定、端末宛先、待受ポートの指定はなく、URL・IP アドレス・認証情報を示す項目の検査も該当なし。退避・両複製の計 4,981 ファイルは実パスとリンク数を確認し、ファイル ID の重複なし。
- [作成処理](../../../../../experiments/player-stage-phase4/migration/candidate.mjs)は初回に 3D を追加して v1 を保全し、改名と旧登録の取込を行う。同じ複製への 2 回目は検査のみ。全ファイルとディレクトリの再適用前後の一致、退避・試用側の不変は作成時の成功条件。独立レビューは完成物を読み取りで確認した。

## 両複製での読込結果

1. [登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)は v2。本人の人物 ID と既存 2D 登録は維持され、Remie に [W1 B の正式 3D](w1-b.md) が加わった。マニフェストと Bundle の固定値が一致。チャッピーの 2D は旧起動先と一致。同じパッケージ ID の 2D を実パスと版で区別し、試用側の人物・姿の ID は引き継いでいない。
2. 両者とも自分の 2D を選択し、移行完了。本人は試用の構図を種別ごとに対応づけ、配信枠は論理 1620×1920、出力 1080×1280。チャッピーは旧座標に倍率差 × (540, 960) を加えた値と一致した。[座標補正](../../../../../apps/runtime-player/src/shared/stage-frame.ts)を別計算し、[構図](../../../../../apps/runtime-player/src/main/stage/framing/stage-framing-store.ts)を再読込した。本人は Spout2 のみ、チャッピーは Browser Source のみ。
3. 保存入力 5 件のうち選択は元と同じ 1 件。校正 4 区分が有効。本人のマッピング全 13 件を保持し、r2242 に対して [復元処理](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-profile-slots.ts)で 18 枠中 16 枠の割当と操作値が一致。警告・失効なし。残り 2 枠は自動割当。[3D 正面合わせ](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/calibration-store.ts)は本人の Stage 内で選択中の入力 ID の SHA-256 をファイル名とする。該当ファイルなし、読込結果は `null`。

## C の実行後の照合

[起動後の比較](../../../../../experiments/player-stage-phase4/migration/restore.mjs)と別に、選択した姿から試験スロットを特定し、元の 108 件、正面合わせの保存先、[実行記録](../../../../../experiments/player-stage-phase4/verify/runtime/run.mjs)を突き合わせた。

両試験とも初回・再起動後の `restored` と最後の `complete` を確認。マッピング 13 文書はすべてバイト一致。書き直された選択文書は JSON が同値、ウィンドウ文書は既存の各枠が残り、動作と環境の設定も同値だった。

- 二人同時の[基本試験](../../../../../experiments/player-stage-phase4/verify/runtime/scenario.mjs)は 2D → 3D → 2D と再起動を記録。104 件がバイト一致。選択とウィンドウは各 2 件を書き直し。3D 校正の追加なし。両者とも 2 回ずつロック解放を確認した。
- 本人のみの[録測試験](../../../../../experiments/player-stage-phase4/verify/input/replay.mjs)は 106 件がバイト一致。本人の選択とウィンドウを各 1 件書き直し。本人の選択中の入力にだけ校正が 1 件増え、Player の読込に成功。3D で初回保存・再起動後復元、両回の 2D 復帰時に開始時の割当との一致を確認した。

## 再現と残る確認

Windows、Node 24.19.0。リポジトリ直下で構文 6 本、試験 6＋4＋6 件が全件成功、省略なし。上記の実データ照合は合成試験とは別に行った。

~~~powershell
$m = 'experiments/player-stage-phase4/migration'
foreach ($name in 'audit','candidate','restore') {
  node --check "$m/$name.mjs"
  node --check "$m/$name.test.mjs"
}
node --test "$m/audit.test.mjs" "$m/candidate.test.mjs" "$m/restore.test.mjs"
$id = '8abf9efe-cfa3-49eb-b2ea-d90dd3569041'
$apply = (Resolve-Path "apps/runtime-player/local/Phase4/migration/$id/apply").Path
node --permission '--allow-fs-read=*' experiments/player-stage-phase4/deploy/prepare.mjs --changes $apply
node --permission '--allow-fs-read=*' "$m/restore.mjs" $id e800b2bb-d0b6-419a-9247-00ad092e56d2
node --permission '--allow-fs-read=*' "$m/restore.mjs" $id 203b7f5b-c749-49d6-9722-6fd9fa256a9e --calibrated
~~~

**チャッピーの Stage Presence は移行前から既定の OFF。** 退避・両複製・基本試験後の 4 か所で唯一の保存済み physiology 文書は r853 用でバイト一致。旧起動先から引き継いだ r844 と[識別値](../../../../../apps/runtime-player/src/main/physiology-profiles/physiology-export-identity.ts)が異なり、4 か所とも読込結果は `missing`、[Player の設定](../../../../../apps/runtime-player/src/main/physiology-profiles/physiology-state.ts)は既定値だった。別の版の設定は転用していない。本人確認でチャッピーの動きも確かめる。

録測側で保存した値は通常版に移さない。通常環境への適用直前には原本の変化を再確認し、本人の初回 3D 正面合わせと実受信は後続 Wave で確かめる。
