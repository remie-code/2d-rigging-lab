# Remie の正式な3D出力

Windows、Node 24。以下はエディターのリポジトリ直下から実行する。登録するのは制作側の `C:/workspace/remie/codex/astra-3d-modeling/output/avatar-player-model/remie/model.stage3d.json`。同じフォルダーに `avatar.bundle` だけを置く。試用版のフォルダーも設定も参照しない。

## 初回のみ

[Phase 3 W2 B](../../../discussion/runtime-player/implementation/reviews/player-stage-phase3/w2-b.md) の `export/local/model` が必要。初回配置は実施済み。照合だけなら2行目を実行する。

~~~powershell
node experiments/player-stage-phase4/migration/remie.mjs --install-initial
node experiments/player-stage-phase4/migration/remie.mjs --verify-initial
~~~

初回は両ファイルの SHA-256 を記録と照合し、隣の一時フォルダーで検証してから名前を変える。出力先があれば同一の初回版だけを受け入れ、上書きしない。照合は正式先だけで実行できる。

## 次回以降の書き出し

1. Player でこの姿を使う作業を終え、次のコマンドで既存の一式を確認。2ファイルを揃えて出力先の外の非公開領域に退避し、コピーのハッシュを照合する。更新中に別の書き出しや読み込みを行わない。

   ~~~powershell
   node experiments/player-stage-phase4/migration/remie.mjs --verify-current
   ~~~

2. [Phase 3 の準備](../../player-stage-phase3/export/README.md)に従い、信頼できる更新素材を使って隔離プロジェクトで通常のビルドと試験を済ませる。標準の `RemieExport.Run` の出力は `local/model`。正式先へは、以下の例を隔離先の `experiments/player-stage-phase3/export/local/Export/Assets/Editor/PublishRemie.cs` に用意して実行する。制作原本や VRChat 用プロジェクトは操作しない。

   ~~~csharp
   using RiggingLab.Stage3D.Exporter;
   public static class PublishRemie
   {
       public static void Run()
       {
           RemieExport.Setup();
           StageExporter.Export(RemieExport.Source(), RemieExport.Configure,
               "C:/workspace/remie/codex/astra-3d-modeling/output/avatar-player-model/remie");
           UnityEngine.Debug.Log("[Stage3D] EXPORTED");
       }
   }
   ~~~

   ~~~powershell
   .\experiments\player-stage-phase3\export\build.ps1 -Method PublishRemie.Run
   node experiments/player-stage-phase4/migration/remie.mjs --verify-current
   ~~~

3. 各コマンドの成功を確認してから次へ進む。[StageOutput](../../../packages/stage3d-exporter/Editor/StageOutput.cs) が新旧の整合性を調べ、フォルダーごと差し替える。`--verify-current` は Git の除外、実パス、2ファイル、内部 ID と Player の読込検査（Bundle の SHA-256 を含む）を確認する。初回のハッシュは更新後には要求しない。失敗時は再登録せず、旧一式が残っているか確認する。切替中断時は親の `.stage3d-*/old` も確認し、必要なら不完全な出力を別に保全してから退避した2点を元の実パスに揃えて戻し、再照合する。
4. 同じ姿を引き継ぐなら、後継版でも実フォルダーと JSON の `modelId`（`remie-v1.7-garmentknot`）を固定する。Player は種別・実パス・この ID で登録を識別し、登録 UUID に構図を保存する。登録名は旧名のまま残り得る。既存の姿を再度開いて描画・構図を確認する。

## 更新時の取り違えを試す

~~~powershell
node --test experiments/player-stage-phase4/migration/remie.test.mjs
~~~

試験は `apps/runtime-player/local/Phase4/migration/` 内で、初回版から Phase 3 W2 B の変更版へ差し替える。Player の登録簿と構図を読み直し、別 ID と破損時も調べる。ローカル素材がない場合やハードリンク作成が禁止された場合は該当試験がスキップされる。Unity や Player は起動しない。
