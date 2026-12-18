# Remie v1.7 GarmentKnot を Stage 用に書き出す

[Wave 1・2 の役割分担](../../../discussion/runtime-player/implementation/orchestration/player-stage-phase3-plan.md)に沿って、[Wave 0 の往復試験](../unity/README.md)で使った素材から、[共通形式](../../../packages/stage3d-format/Runtime/)のモデルを作る。制作元や Player を起動する必要はない。

## 手順

Windows x64、PowerShell、Python 3.11、Unity Hub の標準パスに Unity 2022.3.22f1 と Windows Build Support を用意する。[Phase 1](../../player-3d-runtime/README.md) で準備済みの `experiments/player-3d-runtime/local/Unity` が必要。外部素材を含むため、リポジトリのファイルだけでは出力できない。

隔離プロジェクト `local/Export` を閉じ、リポジトリのルートから次のコマンドを順に実行する。

~~~powershell
.\experiments\player-stage-phase3\export\build.ps1
.\experiments\player-stage-phase3\export\test.ps1
~~~

- [build.ps1](build.ps1) は [prepare.py](prepare.py) で Remie17、Remie17Knot、Remie31、RemieFit5 と lilToon 2.3.2、各設定を複製する。共通形式と [Exporter](../../../packages/stage3d-exporter/Editor/) は隔離先の Packages へ埋め込み、Unity の Newtonsoft.Json 3.2.1 を参照する。Unity は Win64、Built-in、Linear、D3D11 でバッチ実行する。ログは `local/build.log`。
- [test.ps1](test.ps1) は、複製先だけに残った古い素材があれば準備が停止することを一時ディレクトリで確認する。続いて試験コードを追加した同じ Unity プロジェクトを使う。試験用の出力は `local/tests` の配下、ログは `local/test.log`。試験前後で通常出力のハッシュを比較する。通常ビルドで試験コードのコピーを取り除く。実行中の同時操作は避ける。
- Wave 1 からの移行試験には、`local/wave1/model` があれば保存済みの2ファイルの複製を使う。保存済みのモデルがない場合は、試験で作った新しいモデルの JSON から `motion` だけを取り除いて旧形式を再現する。実際の旧出力を証跡に残す場合はビルド前に別保存する。
- `local/` は自動生成用の領域。元の素材、プロジェクト、ログ、作業中の Bundle、実出力を Git へ追加しない。初回取り込みでは lilToon の一部に Shader Unsupported 警告が出る。使用するシェーダーを個別に検査し、シェーダーコンパイルエラー時はビルドを失敗扱いにする。

## 書き出す内容

[RemieExport.cs](RemieExport.cs) がモデル ID `remie-v1.7-garmentknot`、素材・メッシュ、カメラ、[85 骨・2 描画先・7 表情の対応](../motion/contract.md)を指定する。Exporter は毎回元の Prefab から複製し、Animator を止め、複製側で Idle と左右の腕の補正を一度だけ適用する。保存した一時 Prefab でも参照と素材を再検査し、外部 Bundle への依存がないことを確認する。

[Remie の動きの設定](../motion/profile/motion.json)を隔離先の `Assets/Editor/motion.json` に複製し、`StageFormat.ParseMotion` で検査する。身体、顔、髪、ネクタイの係数は `schemaVersion = 1` のモデル情報に `motion.version = 1` として書き出す。入力の録測ファイルやライブ校正を含めない。

受け渡すのは `local/model/model.stage3d.json`（UTF-8）と同階層の `avatar.bundle` のみ。登録する入口は JSON。1 モデルごとに 1 フォルダーを用意し、再出力ではフォルダー名とモデル ID を維持する。試験用のモデルや Unity の付随ファイルを入れない。

新しい一式を出力先と同じ親フォルダーで再生側と共通の `StageFormat.Parse` で検証する。既存の出力先は空か、同じ ID で SHA-256 が一致する一式だけを受け付ける。置換前の既存 JSON に限り `StageFormat.ParseExisting` で `motion` キーがない Wave 1 形式からの移行も認める。空白・改行・プロパティ順の違いは許容する。`motion` が null、不完全、未対応版の場合は移行扱いにせず拒否する。ファイルが使用中・読み取り専用の場合や、破損・別 ID・リンク・無関係なファイルを検出した場合も置換を中止する。

利用側は差し替え中に短時間フォルダーを開けない場合がある。新しいフォルダーへの切り替えに失敗した場合は旧フォルダーを戻す。プロセス強制終了や復元自体の失敗時は、親フォルダーの `.stage3d-*/old` に前の一式が残っていないか確認する。SHA-256 は破損検出用。信頼する制作元からのモデルだけを扱う。
