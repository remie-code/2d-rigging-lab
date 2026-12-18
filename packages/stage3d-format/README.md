# Stage 3D のモデル形式

Unity 2022.3.22f1 用のローカル UPM パッケージ。制作側の [Exporter](../stage3d-exporter/) と [Runtime](../../apps/player-3d/Unity/) が `RiggingLab.Stage3D.Format` を参照する。モデルと固有の素材設定は各制作環境で管理する。

## 読み書きの境界

- 書き出し時は脱力姿勢を適用したモデルと保存した Prefab、読み込み時はインスタンスを検査する。失敗時は `InvalidDataException` の理由を呼び出し元に返す。失敗前のモデルの参照は使い回さない。
- 呼び出し側で UTF-8 の不正バイトを拒否し、BOM を取り除かずに各読取関数に渡す。BOM・JSON の構文違反・キーの重複・欠落・追加・型違いを拒否する。キー順と JSON の空白は問わない。依存は `com.unity.nuget.newtonsoft-json` 3.2.1。
- 新しい出力と Runtime は `StageFormat.Parse(text)` を使う。`schemaVersion` は 1 のまま、身体・顔・髪・ネクタイの調整値を含む `motion`（`version` は 1）が必須。制作側が単独の調整ファイルを読む場合は `StageFormat.ParseMotion(text)` で同じキー・型・値の検査を行う。
- 再出力前に既存モデルを確認する場合だけ `StageFormat.ParseExisting(text)` を使う。旧 Wave 1 の正しい出力は `motion` キーがないため、この場合に限り戻り値の `motion` が null になる。キーが存在し値が null、設定が不完全、版が未対応の場合は拒否する。旧出力はそのまま再生できない。
- `StageFormat.Validate(model)` は復号済みの `StageModel` の版、ID、表示名、対象環境、固定ファイル名、SHA-256 の表記、カメラ、役割・パスの構成、調整値を検査する。実ファイルのハッシュ、外部ファイルとの対応は呼び出し側で確認する。
- `StageFormat.Bind(model, root)` は上記検査を含み、Prefab ルートからの相対パスを各階層で一意に解決する。[身体表現の契約](../../experiments/player-stage-phase3/motion/contract.md)の親子関係、各節の長さ、姿勢、メッシュと形状を照合する。`StageBindings.Bones` は85役割の Transform、`Renderers` は Portrait・Garment の SkinnedMeshRenderer、`Shapes` は Portrait 上の7形状のインデックスを役割名で引ける。
- ルート以下のコンポーネントは Transform、無効かつコントローラーのない Animator、SkinnedMeshRenderer に限定する。役割のない描画対象も含め、メッシュ、骨、材質、シェーダー、主テクスチャーを検査する。TieChest は接触中心として使い、スキニング用の骨参照は要求しない。制作側の永続性・シェーダーコンパイル検査は Exporter が担う。

## CPU 試験

リポジトリ直下から PowerShell で `./packages/stage3d-format/Tests~/test.ps1` を実行する。Editor のインストール先が異なる場合は `-EditorData` に `Editor/Data` のパスを指定する。

Unity 付属の Mono とコンパイラで実際の Core・Animation モジュールと Editor 付属の Newtonsoft.Json に対してコンパイルし、合成 JSON、階層とメッシュを使って正常系・異常系を実行する。`-JsonDll` に解決済み UPM パッケージ内の `Runtime/Newtonsoft.Json.dll`（Editor 用）または `Runtime/AOT/Newtonsoft.Json.dll`（Win64 用）を指定して同じ試験ができる。Unity Editor や GPU は起動しない。実際の描画・AssetBundle・シェーダーは両プロジェクトで別途確認する。

[合成 JSON](Tests~/valid.stage3d.json) は登録試験でも使えるよう空ファイルの SHA-256 を持つ。任意の試験フォルダーに `model.stage3d.json` としてコピーし、空の `avatar.bundle` を隣に置く。この組は登録検査用で、Unity で再生できるモデルは含まない。試験の生成物は Git 対象外の `Tests~/local/` に出す。
