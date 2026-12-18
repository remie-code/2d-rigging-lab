# Wave 0 B　通常版と試用版のモデル・設定の独立照合

**合格。** [合意](../../../architecture/stage-phase4-decisions.md)と[計画](../../orchestration/player-stage-phase4-plan.md)に沿い、[監査](../../../../../experiments/player-stage-phase4/migration/audit.mjs)の結果を保存ファイルとPlayerの読込処理で照合した。移行、アプリ起動、外部接続は行っていない。

## 通常版で保持するもの

- [登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)はv1。本人の既存人物に2Dが1件あり、選択と同じStageの旧起動先は一致。旧設定の取込済み印があり、ルート直下に残る異なる起動履歴は使わない。チャッピーは未登録で、[旧起動先とウィンドウ](../../../../../apps/runtime-player/src/main/stage/selection/legacy-stage-selection.ts)から2Dと構図を復元できる。ウィンドウ文書全体の解析も警告なし。
- 本人の通常・試用の2Dはr2242で、マニフェスト、モデル、アトラス、画像の4点がSHA-256で一致。チャッピーのr844は全4点が異なる。3か所の実ディレクトリは別で、パッケージIDは共通。種別・実ディレクトリ・パッケージIDを組にして照合する。
- 保存入力5件の有効な選択は1件。校正4区分が揃い、試用側に保存入力はない。本人の2Dは[パッケージID・版・外部入力の署名から求めた識別値](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-export-identity.ts)で読み込めた。[復元処理](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-profile-slots.ts)を別途メモリー上で実行し、現行18枠のうち保存16枠の割当と操作値が一致、失効・警告0件。残り2枠は自動割当を使う。
- [3D正面合わせ](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/calibration-store.ts)は本人のStage内で保存入力のIDごとに分かれ、現在の選択先には未保存。初回に本人が合わせ、同じ選択で再起動後の復元を確かめる。[試用時の一時既定](../player-stage-phase3/device-switch-e.md)を移植しない。

## 移行候補への引継ぎ

- 試用登録簿はv2で、人物・姿の登録は通常版と別。現在の選択は2D。通常の2Dは[旧座標の倍率補正](../../../../../apps/runtime-player/src/main/window-state/window-state-document.ts)後も試用構図と異なる。本人の2D選択を保ち、試用の配信枠と2D・3Dそれぞれの構図を通常の登録へ対応づける。チャッピーは自分の旧構図を引き継ぐ。
- [出力](../../../../../apps/runtime-player/src/main/outputs/output-settings.ts)は通常の本人と試用の双方がSpout2のみを明示。通常の本人は配信枠未指定、試用は指定済み。チャッピーは両出力ファイルがなく既定でBrowser Sourceのみ。W2ではこの組合せを明示し、既存のBrowser SourceとChannelの接続情報を保つ。保存内容から実受信は判定できない。
- 試用3Dと[Phase 3書き出し](../player-stage-phase3/w2-b.md)のマニフェストとBundleは両方とも同一。W1で制作側の専用出力を確保する。[更新](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs)時は同じ実ディレクトリと書き出しIDを維持し、旧一式の整合性と更新後の[マニフェスト・Bundle](../../../../../apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts)を照合する。今回の固定ハッシュは初回素材の確認用。
- [Aの退避](w0-a.md)と通常版で、登録簿、本人の選択・入力・両出力、両者の旧起動情報、チャッピーのウィンドウ・接続情報、本人の全マッピング13件の計23件がSHA-256で一致。旧版登録簿の控え、本人の配信枠、チャッピーの選択・両出力の計5件は双方で未作成。
- W2は隔離複製で、改名・旧登録の取込より先に既存人物へ3Dを追加して元のv1をそのまま保全する。差分は登録簿と控え、本人の選択文書と配信枠、チャッピーの選択文書と両出力に限定。再適用と適用直前の原本照合が必要。

## 再現

Windows、Node 24.19.0。リポジトリ直下で構文2件、[試験](../../../../../experiments/player-stage-phase4/migration/audit.test.mjs)6件すべて成功。通常実行とファイル読取だけを許可した実行で監査結果が一致した。監査の成功は移行前の資料を読み取れたことを示す。退避との照合、16枠の復元、実機での切替はコマンドの判定範囲外。

~~~powershell
node --check experiments/player-stage-phase4/migration/audit.mjs
node --check experiments/player-stage-phase4/migration/audit.test.mjs
node --test experiments/player-stage-phase4/migration/audit.test.mjs
node experiments/player-stage-phase4/migration/audit.mjs
node --permission '--allow-fs-read=*' experiments/player-stage-phase4/migration/audit.mjs
~~~
