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

- 版1（Remie）は[従来の身体表現](../../experiments/player-stage-phase3/motion/contract.md)を維持する。hair と tie、必須85役割の骨、Portrait と Garment、Portrait 上の7形状を使う。
- 版1のみ、`bones` に `LowerLeg.L`、`Foot.L`、`LowerLeg.R`、`Foot.R` の4件をまとめて追加できる。左右とも UpperLeg、LowerLeg、Foot の順に直接つなぎ、各節に正の長さとスキニング用の骨参照を持たせる。省略時は従来の上腿までの動作を維持する。自律演技用の調整ファイルにも脚を指定する場合は同じ骨を参照する。[再出力手順](../stage3d-exporter/README.md)
- 版2（チャッピー）は共通の15役割の骨と `swings` 配列（0～32件）を使う。各要素に固有の role と親（Head、Chest、Hips のいずれか）を指定し、対応する骨を bones に登録する。短い毛束や飾りを個別の支点で揺らす。調整範囲は [StageSwing](Runtime/Motion/StageMotionProfile.cs) を参照。
- 版2の Portrait は従来の7形状に上下左右の視線、左右のウィンク、MouthSmile を加えた14形状。Garment に加えて Ink を持ち、Ink_A ～ Ink_O の5役割で口の線を母音に同期する。登録された全形状を常に自動駆動するわけではない。
- 版2だけは Portrait に `Startled`、`WrySmile`、`MouthFlat` の3役をまとめて加えられる。`StageFormat.RequiredShapes` は従来の19役を返し、`StageFormat.ExpressionShapes` で追加分を取得する。追加の有無は Bind 後の `Shapes` から判断する。旧 Runtime に渡すモデルは19役を維持する。

## 自律演技のモデル調整（任意）

モデルの2ファイルとは別に、`<userData>/stage3d-motions/profiles/<bundle-sha256>.json` を置く。[合成例](Tests~/valid.calibration.json)の値やパスは実際のモデルに合わせて測り直す。親が確認した調整ファイル自体のハッシュを呼び出し側でも照合し、`StageFormat.ParseCalibration(text)`、`StageFormat.BindCalibration(calibration, model, root, bindings)` の順に渡す。`bindings` は同じモデルのインスタンスで `StageFormat.Bind` したものを使う。これらの検査では骨を動かさない。調整がない場合や拒否された場合も、元のモデルとバインドはそのまま使える。

- `version` は1、`modelId` と `sha256` は manifest の ID と bundle のハッシュに一致させる。`heightM` は髪や飾りを除いた足裏から頭頂までの正の身長（m）。
- `rest` は `{role,rotation}` の配列。共通の身体15役、登録した指、下記の脚が対象で、各役の基準局所回転への補正を単位四元数 [x,y,z,w] で記す。補正のない役は省略し、すべて無補正なら空配列にする。
- 任意の `legs` は `{role,path}` の4件。左右の UpperLeg 直下に LowerLeg、その直下に Foot を指定する。末尾は .L / .R。各節に正の長さとスキニング用の骨参照が必要。4本が揃うと `HasPlantedFeet` が有効になる。
- 任意の `contacts.chinRight` は Head と Hand.R それぞれの局所接触点 `headPointM` と `handPointM`（[x,y,z]、m）、頭に対する手首の単位四元数 `wristRotation`、モデル座標での肘の曲げ方向 `elbowDirection`（ゼロでない [x,y,z]）を指定する。指30役も揃った場合だけ `HasChinRight` が有効になる。

## 自律入力の演技読込

[`StageMotionLibrary.Load(approval, model, bindings, root)`](Runtime/Motion/StageMotionLibrary.cs) は、親の承認一覧1ページと、読込済みモデルの実体を受け取る。最後の `root` はアバターの Transform。承認一覧の `root` は親が解決した `<userData>/stage3d-motions` の絶対パスとする。

- `speech` と `neutral` はそれぞれ `{id,sha256}` の配列。種別ディレクトリ直下の `<id>.json` だけを対象に、リンク、名前、バイト列の SHA-256、UTF-8、内容を検査する。任意の `profileSha256` は上記の調整ファイル自体のハッシュ。両配列が空で調整もないとき、ディレクトリは未作成でよい。
- [演技の形式](../../discussion/ai-cohost/implementation/waves/chappy-stage3d/wave-0-d.md)に従い、誤った演技は個別に除外する。調整の検査失敗は `Capabilities.profileIssue` に返す。実際の形状・指・袖・接地・接触・視線の能力と、再生できる発話・待機の ID を別々に返す。
- 発話・持続姿勢・一時仕草で使えるのは、身体の回転、指、腰の位置、右手と顎の接触、表情、視線。腰の移動には両脚の校正、接触には右手指を含む30役と顎の校正、視線には4方向の形状が必要。モデルにない顔役を省略できるのは `optionalTargets` に明示した場合だけで、少なくとも1本の有効なトラックが必要。
- 待機の `sustained` は終端の姿勢を保つ。`temporary` は持続姿勢に重ねる差分で、各トラックの最初と最後の値はゼロ、回転は恒等（[0,0,0,1] または [0,0,0,-1]）にする。`when` と `multipliers` では attention、focus、participation を併用できる。親が選出し、Unity も読込時に条件の軸と値域を検査する。
- [StageClip](Runtime/Motion/StageClip.cs) は読込時のキーを保持し、`HasTarget("face.Blink")` と `Face("Blink", timeMs)` 等で参照する。時刻はクリップ先頭からのミリ秒。範囲外は端値を保つ。[身体の評価](Runtime/Motion/StageClip.Body.cs)では `Rotation("Hand.R", timeMs)` がルート座標、`Finger("Index3.R", timeMs)` が親に対する局所回転の差分を返す。両方とも短い側の球面補間で、基準回転に左から掛ける。`Hips` は身長比の位置差、`Gaze` は右・上が正の視線、`GazeWeight` と `ChinRight` は重みを返す。回転以外は線形補間。未指定のトラックの戻り値は回転が恒等、ほかはゼロ。単独の再生開始、割り込み時の CueMs、部位別の減衰および接触の保持と解放は再生側が選択する。

## 任意の指

両版ともトップレベルの `fingers` を省略できる。その場合は従来どおり手首までを解決し、`StageBindings.Fingers` は空になる。指定する場合は `bones` と同じ `{role, path}` の配列で、Thumb、Index、Middle、Ring、Little に節番号 1～3 と .L または .R を付けた全30役割を各1回指定する。例は `{"role":"Index1.L","path":"Rig/left/palm/a"}`。第1節の親は同側の Hand、第2・3節の親は直前の節。骨とメッシュを含めてパスは一意で、各節にはスキニング用の骨参照が必要。null、空配列、片手だけの定義は拒否する。

制作側は `StageExporter.Export` の configure 内で、複製したモデルの Transform を論理役割に対応付け、`model.fingers = StageFingerPaths.FromRig(clone.transform, joints)` で設定する。アセット上の名称は任意。従来の `bones` の件数は変えない。旧 Runtime は未知のフィールドを拒否するため、新しい Runtime と組み合わせる。

## 任意の袖

両版とも `fingers` とは独立に、トップレベルの `sleeves` へ `{role, path}` を4件指定できる。左右の `Sleeve.L`、`Sleeve.R` は同側の LowerArm 直下にあるスキニング用の袖根。各 `SleeveEnd.L`、`SleeveEnd.R` は対応する袖根の子孫で、初期姿勢で袖根と異なる位置に置く。末端のスキニングは不要。パスは骨・メッシュ・指を含め一意にする。省略すると袖の補正は無効。旧 Runtime で使用するモデルには追加しない。

制作側は `model.sleeves = StageFingerPaths.SleevesFromRig(clone.transform, anchors)` で設定する。挙手中に袖根から末端への向きが鉛直下から15度を超えると、左右別に初期のねじれを保った下向きの姿勢に近づける。袖口の折れや身体との衝突は解決しないため、衣装ごとに確認する。

## CPU 試験

リポジトリ直下から PowerShell で `./packages/stage3d-format/Tests~/test.ps1` を実行する。Editor のインストール先が異なる場合は `-EditorData` に `Editor/Data` のパスを指定する。

Unity 付属の Mono とコンパイラで実際の Core・Animation モジュールと Editor 付属の Newtonsoft.Json に対してコンパイルし、合成 JSON、階層とメッシュを使って正常系・異常系を実行する。`-JsonDll` に解決済み UPM パッケージ内の `Runtime/Newtonsoft.Json.dll`（Editor 用）または `Runtime/AOT/Newtonsoft.Json.dll`（Win64 用）を指定して同じ試験ができる。Unity Editor や GPU は起動しない。実際の描画・AssetBundle・シェーダーは両プロジェクトで別途確認する。

[版1の7役](Tests~/valid.stage3d.json)、[版2の19役](Tests~/valid-v2-19.stage3d.json)、[版2の22役](Tests~/valid-v2-22.stage3d.json) は登録試験でも使えるよう空ファイルの SHA-256 を持つ。任意の試験フォルダーに `model.stage3d.json` としてコピーし、空の `avatar.bundle` を隣に置く。この組は登録検査用で、Unity で再生できるモデルは含まない。試験の生成物は Git 対象外の `Tests~/local/` に出す。
