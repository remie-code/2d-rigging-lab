# Stage 3D のモデル形式

Unity 2022.3.22f1 用のローカル UPM パッケージ。制作側の [Exporter](../stage3d-exporter/) と [Runtime](../../apps/player-3d/Unity/) が `RiggingLab.Stage3D.Format` を参照する。モデルと固有の素材設定は各制作環境で管理する。

## 読み書きの境界

- 書き出し時は脱力姿勢を適用したモデルと保存した Prefab、読み込み時はインスタンスを検査する。失敗時は `InvalidDataException` の理由を呼び出し元に返す。失敗前のモデルの参照は使い回さない。
- 呼び出し側で UTF-8 の不正バイトを拒否し、BOM を取り除かずに各読取関数に渡す。BOM・JSON の構文違反・キーの重複・欠落・追加・型違いを拒否する。キー順と JSON の空白は問わない。依存は `com.unity.nuget.newtonsoft-json` 3.2.1。
- 新しい出力と Runtime は `StageFormat.Parse(text)` を使う。`schemaVersion` は 1 のまま、`motion.version` で下記の構成を選ぶ。単独の調整ファイルは `StageFormat.ParseMotion(text)` で同じ検査を行う。書き出しは `StageFormat.Serialize(model)` を使い、選択しなかった版のフィールドを省く。JsonUtility は空の配列やオブジェクトを補うことがある。
- 再出力前に既存モデルを確認する場合だけ `StageFormat.ParseExisting(text)` を使う。旧 Wave 1 の正しい出力は `motion` キーがないため、この場合に限り戻り値の `motion` が null になる。キーが存在し値が null、設定が不完全、版が未対応の場合は拒否する。旧出力はそのまま再生できない。
- `StageFormat.Validate(model)` は復号済みの `StageModel` の版、ID、表示名、対象環境、固定ファイル名、SHA-256 の表記、カメラ、役割・パスの構成、調整値を検査する。実ファイルのハッシュ、外部ファイルとの対応は呼び出し側で確認する。
- `StageFormat.Bind(model, root)` は上記検査を含み、Prefab ルートからの相対パスを各階層で一意に解決する。親子関係、各節の長さ、姿勢、メッシュと形状を照合する。`StageBindings.Shapes` のインデックスは同じ役割名の `ShapeRenderers` 上で使う。
- ルート以下のコンポーネントは Transform、無効かつコントローラーのない Animator、SkinnedMeshRenderer に限定する。役割のない描画対象も含め、メッシュ、骨、材質、シェーダー、主テクスチャーを検査する。TieChest は接触中心として使い、スキニング用の骨参照は要求しない。制作側の永続性・シェーダーコンパイル検査は Exporter が担う。

## モデルごとの構成

どちらも body と face が必須。Player の登録時に版と基本構成を確認し、Unity 側で各項目の値と実体を検査する。

- 版1（Remie）は[従来の身体表現](../../experiments/player-stage-phase3/motion/contract.md)を維持する。hair と tie、85役割の骨、Portrait と Garment、Portrait 上の7形状を使う。
- 版2（チャッピー）は共通の15役割の骨と `swings` 配列（0～32件）を使う。各要素に固有の role と親（Head、Chest、Hips のいずれか）を指定し、対応する骨を bones に登録する。短い毛束や飾りを個別の支点で揺らす。調整範囲は [StageSwing](Runtime/Motion/StageMotionProfile.cs) を参照。
- 版2の Portrait は従来の7形状に上下左右の視線、左右のウィンク、MouthSmile を加えた14形状。Garment に加えて Ink を持ち、Ink_A ～ Ink_O の5役割で口の線を母音に同期する。登録された全形状を常に自動駆動するわけではない。

## 任意の指

両版ともトップレベルの `fingers` を省略できる。その場合は従来どおり手首までを解決し、`StageBindings.Fingers` は空になる。指定する場合は `bones` と同じ `{role, path}` の配列で、Thumb、Index、Middle、Ring、Little に節番号 1～3 と .L または .R を付けた全30役割を各1回指定する。例は `{"role":"Index1.L","path":"Rig/left/palm/a"}`。第1節の親は同側の Hand、第2・3節の親は直前の節。骨とメッシュを含めてパスは一意で、各節にはスキニング用の骨参照が必要。null、空配列、片手だけの定義は拒否する。

制作側は `StageExporter.Export` の configure 内で、複製したモデルの Transform を論理役割に対応付け、`model.fingers = StageFingerPaths.FromRig(clone.transform, joints)` で設定する。アセット上の名称は任意。従来の `bones` の件数は変えない。旧 Runtime は未知のフィールドを拒否するため、新しい Runtime と組み合わせる。

## 任意の袖

両版とも `fingers` とは独立に、トップレベルの `sleeves` へ `{role, path}` を4件指定できる。左右の `Sleeve.L`、`Sleeve.R` は同側の LowerArm 直下にあるスキニング用の袖根。各 `SleeveEnd.L`、`SleeveEnd.R` は対応する袖根の子孫で、初期姿勢で袖根と異なる位置に置く。末端のスキニングは不要。パスは骨・メッシュ・指を含め一意にする。省略すると袖の補正は無効。旧 Runtime で使用するモデルには追加しない。

制作側は `model.sleeves = StageFingerPaths.SleevesFromRig(clone.transform, anchors)` で設定する。挙手中に袖根から末端への向きが鉛直下から15度を超えると、左右別に初期のねじれを保った下向きの姿勢に近づける。袖口の折れや身体との衝突は解決しないため、衣装ごとに確認する。

## CPU 試験

リポジトリ直下から PowerShell で `./packages/stage3d-format/Tests~/test.ps1` を実行する。Editor のインストール先が異なる場合は `-EditorData` に `Editor/Data` のパスを指定する。

Unity 付属の Mono とコンパイラで実際の Core・Animation モジュールと Editor 付属の Newtonsoft.Json に対してコンパイルし、合成 JSON、階層とメッシュを使って正常系・異常系を実行する。`-JsonDll` に解決済み UPM パッケージ内の `Runtime/Newtonsoft.Json.dll`（Editor 用）または `Runtime/AOT/Newtonsoft.Json.dll`（Win64 用）を指定して同じ試験ができる。Unity Editor や GPU は起動しない。実際の描画・AssetBundle・シェーダーは両プロジェクトで別途確認する。

[合成 JSON](Tests~/valid.stage3d.json) は登録試験でも使えるよう空ファイルの SHA-256 を持つ。任意の試験フォルダーに `model.stage3d.json` としてコピーし、空の `avatar.bundle` を隣に置く。この組は登録検査用で、Unity で再生できるモデルは含まない。試験の生成物は Git 対象外の `Tests~/local/` に出す。
