# Wave 1 C　Windows 版のモデル読込と静止画

[実施計画](../../orchestration/player-stage-phase3-plan.md)・[Wave 0 の実証と契約](w0-c.md)・[Stageとの通信](w0-a.md)・[配信枠](w0-f.md)。

## 独立レビュー

**C2・C3はループ1で合格。** 専用Exporterの実モデルを再生側だけで読み、顔・髪・眼鏡・衣装・透過を保った。クリーンビルドでも同じ構図の静止画が全画素で一致した。Wave 1 の範囲に要修正差分はない。

### 実施条件と再現手順

Windows x64、Unity 2022.3.22f1、Mono、Built-in、D3D11、Linear、RTX 4070 SUPER。[再生側の手順](../../../../../apps/player-3d/README.md)に従い、Bの `experiments/player-stage-phase3/export/local/model/model.stage3d.json` の絶対パスを `$model` に設定する。Wave 0 の `experiments/player-stage-phase3/unity/local/evidence/rest.png` を用意し、リポジトリ直下で `./apps/player-3d/build.ps1`、`python -B apps/player-3d/tests/static.py`、`./apps/player-3d/tests/clean-build.ps1 -Model $model` を順に実行する。独立レビューでは保存済みのログと実行ファイル、ソースを照合し、画像を目視して Pillow と NumPy で再集計した。Unity・GPU・OBS は再起動していない。

### C2　読込と描画

証跡は `apps/player-3d/local/static-s2fhigsf/` の23本のログ、6枚のPNG、`report.json`。正常6件で、実ファイルから再計算したSHA-256、書出しID、PNG実寸が各ログの `READY` と一致した。この6件すべてで5描画対象の lilToon とテクスチャー、各169本の骨参照を確認した。異常系17件では要求ID・ハッシュ、枠・構図、版・対象環境、パス・JSON、bundleの欠損・破損・形式、骨・表情の不一致を所定の理由で拒否し、`READY` もPNGもなかった。

- 比較用の平行投影 `reference.png` は1280×1280で、Wave 0 の `rest.png` とRGBA差0。透明黒1,075,824、中間α 4,089、不透明558,487画素。透視投影でも赤い目、細い丸眼鏡、前髪と左右の毛先、黒い袖やネクタイの赤い縁を確認した。6枚すべてでαゼロのRGBもゼロ。[縮小処理](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/Resources/StageResolve.shader)は線形空間でαを割り戻す。
- モデル指定の高さ1.33 m、距離2 m、縦画角28.6度を固定。幅1080から1620へ広げた `wide.png` の左右各270画素を除くと `normal.png` とαが一致し、RGB差は138画素、最大19階調。上端はともに316。出力だけ1080×1280にした `small.png` と広い画像を同寸に縮小したもののα平均絶対差は0.139階調だった。
- `pan.png` は右230・下90の移動を戻した重複範囲で629画素に差があり、最大198階調。α差は輪郭の3画素で最大64階調、各チャンネルの平均絶対差は0.00035階調未満。1.25倍の `zoom.png` は上端154で、中心基準の計算値155との差は1画素。

### C3　再生側の再構築と残る確認

`tmp/c3-52c3477e/` に複製した入力56ファイルは現行ソースとバイト単位で一致。空シーンと共用UPMを使い、モデルと制作パッケージを含まない。同配下の `apps/player-3d/local/` にある `build.log` で構図・投影・表示領域の検査通過とビルド終了コード0、`Stage3D.exe` のPEヘッダーでAMD64、`snapshot.log` で外部モデルの読込成功を確認。`snapshot.png` とC2の `small.png` はRGBA差0、ファイルのSHA-256も `a2fcd1c90d3d228ecaec848905a3df8f62f5db41eeade3e092ac02004ca40c34` で一致し、`compare.json` と整合した。

初回の起動登録漏れと終了処理の例外は修正済み。両ビルドの `ScriptingAssemblies.json` と `RuntimeInitializeOnLoads.json` に Assembly-CSharp と StagePlayer.Launch があり、正常ログに終了時例外はない。窓での操作・再表示、Stageとの通信、動作、送受信時の透過と速度は後続で実機確認する。

## 担当の境界

- Bの[専用Exporter](../../../../../packages/stage3d-exporter/)とCの[再生プロジェクト](../../../../../apps/player-3d/Unity/)は [共用UPM](../../../../../packages/stage3d-format/) に依存する。制作側と再生側の間で受け渡すのは同一フォルダーの `model.stage3d.json` と `avatar.bundle`。再生プロジェクトに制作側へのパスや外部モデル、lilToonの制作パッケージを置かない。
- [StageModel](../../../../../packages/stage3d-format/Runtime/StageModel.cs) はカメラ・骨・描画対象・表情の対応表。[StageFormat](../../../../../packages/stage3d-format/Runtime/StageFormat.cs) が書き出しと読込の両方で検査する。今回の動作に必要な論理名は85骨・2描画対象・7表情。制作時の名前やフォルダー構成はモデル情報から引く。Aが利用できる[合成例](../../../../../packages/stage3d-format/Tests~/valid.stage3d.json)は空ファイルのハッシュを持ち、実モデルを含まない。
- [StageManifest](../../../../../apps/player-3d/Unity/Assets/Stage/Contract/StageManifest.cs) は指定ファイルと要求ID・ハッシュの整合性、[StageAvatar](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAvatar.cs) は実際の成果物と再生インスタンスを扱う。Aは登録UUIDと書出しIDを分け、起動ごとに書出しIDをCへ渡す。今回のCLIで得る静止画を、Stageとの接続や送信開始の証拠には使わない。
- Unity用の2パッケージを [pnpmのワークスペース](../../../../../pnpm-workspace.yaml) から除外した。依存検査 `node scripts/check-dependencies.mjs` と `node scripts/check-soul-zone-boundary.mjs` は通過。全体検査の `check-source-organization.mjs` は `apps/runtime-player/src/main/physiology/index.ts` の再エクスポート以外の処理、`check-psd-parser-import-boundary.mjs` は `apps/editor/src/editor-workflow/browser-psd-parser-adapter.test.ts` の直接importを各1件検出した。該当ファイルと両検査は基点 `121fa4cd` から変更なし。

## Wave 2 への引継ぎ

1. CがStageからのローカル通信を開き、版・セッション・連番・種別を検査する。Eの `RiggingLab.Stage3D.Input.StageInputInbox` をセッション単位で作成し、受信スレッドで `Accept(JObject message, double receivedMs)` に行全体と単調時計の受信時刻を渡す。受理後に `inputAck` を返し、構造不正の `InvalidDataException` は接続エラーとする。EはUnity APIに触れず、遅延した古い観測を適用しない。
2. Cの描画ループが同じ単調時計で1回ずつ `Read(double nowMs)` を呼び、最新の `StageInputFrame` と経過秒をDに渡す。Dの `Assets/Stage/Motion` は [モデルごとの調整値](../../../../../experiments/player-stage-phase3/motion/contract.md) と `StageBindings` から動作を作る。共用UPMへの `motion.version` と調整値の追加はB・C・Dで合わせる。
3. 送信開始、同名の照合、解放、窓を閉じた後の描画継続は [Wave 0 の設計](w0-c.md) に従い別途実機試験する。Spout2 SDK 2.007.017 の `SpoutDX.cpp` では `SetSenderName` 自体も `CleanSenders()` を呼び、他のStageの登録を掃除する可能性がある。Fと同じく外部SDK原本を変更せず、ビルド時の複製で当該呼出しを除外して対象名だけを確認する。実配信に使う送信名や通常設定に触れない。動作、追跡や再校正、連続描画と受信の速度はこの静止画試験の判定対象外。

4. Aへ返す `error` のコードは `MODEL_MISSING`、`MODEL_INVALID`、`MODEL_INCOMPATIBLE`、`MODEL_CHANGED`、`MODEL_LOAD`、`RENDER_FAILED`、`OUTPUT_CONFLICT`、`OUTPUT_FAILED`、`IPC_INVALID`、`INPUT_INVALID`、`FRAME_FAILED`、`RUNTIME_FAILED`。未知のコードは最後のものとして扱う。Aが画面に出す理由はコードから決め、実行時メッセージを直接表示しない。対応する要求番号 `replyTo` がないエラーは致命的とし、送信開始要求に対する失敗時は送信停止を確認してプレビューを残す。

## 共用UPMの独立レビュー

### 初回　役割と実体の照合

**C1はループ1で合格。** 専用Exporterから出力したローカルモデルを対象に、[受け渡し形式](w0-c.md)・[登録時の分担](w0-a.md)・[身体表現の契約](../../../../../experiments/player-stage-phase3/motion/contract.md)と照合した。共用UPMとワークスペース設定に要修正差分はない。

- [StageExporter](../../../../../packages/stage3d-exporter/Editor/StageExporter.cs) は姿勢適用後と保存後、StageAvatar は生成したインスタンスで同じ `StageFormat.Bind` を呼ぶ。版・ID・カメラ・役割表に続き、パスの一意性、直接の親、有限な姿勢と節長、スキニングの骨参照、メッシュ上の表情、役割のない描画対象も含む材質・シェーダー・主テクスチャーを検査する。接触中心の TieChest だけはスキニングの骨に含める必要がない。共用部は UnityEditor や固有の素材名に依存せず、実ファイル照合と制作時の永続性検査を呼び出し側に分けている。
- リポジトリ直下で `./packages/stage3d-format/Tests~/test.ps1` を再実行。Unity 2022.3.22f1 付属の Mono で Core・Animation モジュールに対して警告をエラー扱いにしてコンパイルできた。[CPU試験](../../../../../packages/stage3d-format/Tests~/FormatTests.cs)は合成階層の正常系・境界値・形状順の違いを通過し、欠損・重複・同名兄弟・親違い・ゼロ長・非有限値・破損した描画参照などの異常系75件を所定の理由で拒否。`pnpm.cmd list -r --depth -1` はルート込み14件で、差分はUnity用2パッケージの除外のみ。
- Nodeで契約から組み立てた役割一覧と、合成例・Bの `experiments/player-stage-phase3/export/local/model/model.stage3d.json` を別途照合した。双方で85骨のうちHipsを除く84件の親パス、骨と2描画対象のパスの一意性、Portraitの7表情が一致。Bの `avatar.bundle` は31,092,720バイト、SHA-256は `01aede3aa1c28544332f72ff9abdcf098938c3b0f4e7463d3f6460d598343e8a` でJSONと一致した。

論理名と実体名の対応は制作側が指定するため、同じ親を持つ左右の眼など、階層上どちらも成立する割当の意図までは共用検査から判別できない。採用モデル固有の対応は[制作側の試験](../../../../../experiments/player-stage-phase3/export/Tests/Editor/ExportTests.cs)で照合する。今回の独立レビューではUnity Editor・GPUを起動しておらず、実機読込・画像・製品Runtimeの判定は別途行う。

### 追補　再出力と読込でのJSON検査

**C1の追加差分も合格。** [StageOutput](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs) は公開前の新旧両方、StageManifest は読込時に、厳密なUTF-8復号の結果を共用の [StageFormat.Parse](../../../../../packages/stage3d-format/Runtime/StageFormat.Json.cs) に渡す。BOM、JSONの構文違反、重複・欠落・余計なキー、型違いを復号済みオブジェクトへの変換前に拒否し、その後に `Validate` を通す。必須の `camera.heightM` の欠落を数値0として扱わず、キー順や空白の違いは許容する。共用UPMの依存指定と再生側のロックファイルは `com.unity.nuget.newtonsoft-json` 3.2.1で一致し、アセンブリ定義が `Newtonsoft.Json.dll` を明示参照している。

- `./packages/stage3d-format/Tests~/test.ps1` を既定のEditor付属DLLで実行し、さらに `-JsonDll` に解決済みUPM 3.2.1の `Runtime/Newtonsoft.Json.dll` と `Runtime/AOT/Newtonsoft.Json.dll` を順に指定した。全3回ともコンパイルと正常系が通り、初回75件と追加32件の計107件を期待した理由で拒否した。
- AOT版でコンパイルしたCPU試験の `StageFormat.Parse` にMonoのC#対話環境からBの実出力JSONを渡し、85骨・2描画対象・7表情を確認。メモリ上で `heightM` の欠落、文字列化、Unicodeエスケープによる同一キーの重複、大文字の別キー追加、単精度の範囲を超える `1e+40`、および `shapes` の重複を個別に与えた6件はすべて `InvalidDataException` となった。実ファイルは変更していない。
