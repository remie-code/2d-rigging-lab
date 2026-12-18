# Wave 1 B　Remie の正式出力と更新の独立照合

**合格。** [計画](../../orchestration/player-stage-phase4-plan.md)の条件を満たす。W2 の隔離候補では本人の既存人物へ `C:/workspace/remie/codex/astra-3d-modeling/output/avatar-player-model/remie/model.stage3d.json` を登録する。[W0](w0-b.md) の試用3Dの構図は、登録後に得た姿の UUID に対応づける。

## 正式先の確認

正式先と [Phase 3 W2 B](../player-stage-phase3/w2-b.md) の `export/local/model` を読み取りだけで比較した。双方とも下記2点のみ。各階層で実パスが一致し、4ファイルのファイル ID はすべて異なり、リンク数は各1。制作側の `git check-ignore -v` で両ファイルとも `.gitignore` 25行目の対象、`git ls-files` で追跡0件。正式先の親には `remie` だけがある。

| ファイル | バイト数 | 独立に再計算した SHA-256（両方とも記録と一致） |
|---|---:|---|
| model.stage3d.json | 22,011 | `4a170e78559e36f7fc03a11f4880209172dc8d27538cb21ba45d828b1bd40e45` |
| avatar.bundle | 31,090,375 | `f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71` |

## 後継版と再現

[更新手順](../../../../../experiments/player-stage-phase4/migration/README.md)の呼出先を [準備処理](../../../../../experiments/player-stage-phase3/export/prepare.py)、[ビルド](../../../../../experiments/player-stage-phase3/export/build.ps1)、[書き出し](../../../../../experiments/player-stage-phase3/export/RemieExport.cs)、[置換処理](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs)と照合した。作業を止め、旧2点の退避と照合を済ませてから更新する。**後継版でも実フォルダー `remie` と内部の `modelId`（`remie-v1.7-garmentknot`）を維持する。** 更新後は `--verify-current` で確認する。初回ハッシュの固定は初回だけ。

Windows、Node 24.19.0。リポジトリ直下で次を再実行し、構文2件、正式先の照合2件が成功。[隔離試験](../../../../../experiments/player-stage-phase4/migration/remie.test.mjs)は通常権限で2件成功、ハードリンク作成不可で1件省略。権限を追加して再実行し、3件成功、省略0件。

~~~powershell
node --check experiments/player-stage-phase4/migration/remie.mjs
node --check experiments/player-stage-phase4/migration/remie.test.mjs
node experiments/player-stage-phase4/migration/remie.mjs --verify-initial
node experiments/player-stage-phase4/migration/remie.mjs --verify-current
node --test experiments/player-stage-phase4/migration/remie.test.mjs
~~~

- 一時領域で初回配置と再実行が成功。余分なファイル、ハードリンク、変更済みの初回データは上書きを拒否した。
- W2 B の変更版 JSON と対応する Bundle のハッシュも別途再計算し、試験の固定値と一致。差し替え後に [Player の読込処理](../../../../../apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts)で変更版を解決でき、[登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)の人物・姿の UUID、選択と構図が再読込後も一致した。
- 別 ID は既存登録からの読込を拒否。新規登録すると別 UUID になり構図を引き継がない。Bundle 破損は読込・登録とも拒否し、登録簿と構図を維持した。

レビューでは正式先への再配置、通常設定の操作、Unity・Player の起動は行っていない。正式先への次回書き出しはコード照合まで。描画と実際の見え方は後続 Wave で確認する。
