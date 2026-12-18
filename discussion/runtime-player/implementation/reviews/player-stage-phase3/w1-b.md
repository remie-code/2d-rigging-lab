# Wave 1 B　制作側の書き出しと再出力

**独立レビュー2回目で合格。** 1回目は既存 JSON の必須キー欠落を見逃すため要修正。共通の検査を使った修正後、Unity 34件と Python 1件がすべて成功した。Wave 1 B に要修正の残差なし。

## 設計適合

[合意](../../../architecture/stage-phase3-decisions.md)と[工程](../../orchestration/player-stage-phase3-plan.md)を基に、[登録](w0-a.md)・[形式](w0-c.md)・[身体](w0-d.md)・[カメラ](w0-f.md)の引継ぎを照合した。B の新規ファイル全体、[共通形式](../../../../../packages/stage3d-format/Runtime/)、隔離プロジェクトへのコピー、実出力とログを確認した。レビュー側では Unity を起動していない。

- [Exporter](../../../../../packages/stage3d-exporter/Editor/StageExporter.cs) は Editor 専用。Unity 2022.3.22f1、Windows x64、Built-in、Linear、D3D11 を検査する。制作側の [RemieExport](../../../../../experiments/player-stage-phase3/export/RemieExport.cs) が安定 ID、素材、基準カメラと役割を設定。元の Prefab から毎回複製し、Animator を無効にしてコントローラーを外す。[Phase 1](../../../../../experiments/player-3d-runtime/Assets/Editor/BuildWave1.cs) と同じ Idle の座標変換と世界 +Z 軸の腕補正を一度適用する。
- 複製と保存済み Prefab の両方で共通の `StageFormat.Bind` を使い、階層、リンク長、Transform、形状、全描画対象の骨と素材を検査。制作側では永続性とシェーダーのコンパイルも検査する。スクリプト依存、複数 Bundle、外部 Bundle 依存を拒否する。
- [StageOutput](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs) は同じ親の下で新旧を分け、検査後にフォルダー単位で切り替える。既存 ID と既存 Bundle の整合を確認し、新旧のハッシュが異なる同一 ID の更新を認める。交換に失敗した場合は旧フォルダーを戻す。差し替え中は一時的に対象が存在しないことがある。

## 実出力と独立照合

以下は [export](../../../../../experiments/player-stage-phase3/export/) の Git 対象外の `local/` 起点。Phase 1 の準備済み素材4フォルダー内の30ファイルと lilToon 2.3.2 の768ファイルを隔離先と個別にハッシュ照合し、一致した。

- `build.log` は終了値0。使用素材の一覧に5組の PNG とマテリアル、FBX、GarmentKnot、lilToon と一時 Prefab があり、スクリプトと DLL は各 0.0 KB。初回取り込みの `Shader Unsupported` は160行、`Shader error in` は0行。試験後の作業用 manifest も Prefab 1件、外部依存なし。
- `model/` は UTF-8 の `model.stage3d.json` と `avatar.bundle` の2件。ID は `remie-v1.7-garmentknot`、入口は `avatar`、基準カメラは高さ 1.33 m、距離 2 m、縦画角 28.6°。Bundle は 31,092,720 バイト。実測 SHA-256 `01aede3aa1c28544332f72ff9abdcf098938c3b0f4e7463d3f6460d598343e8a` は JSON、ビルドログと一致。JSON 自体は `154f342fa2cf170aa84c8fd5b51e9ef809332b2b56b5d2f0a2f347c1978949b4`。
- Wave 0 の `unity/local/Export/Assets/Avatar.prefab` で GameObject と Transform を fileID で結び、親をたどって再構成した85骨と2描画先の全パスが正式 JSON と一致。Portrait 上の7形状は[身体表現の契約](../../../../../experiments/player-stage-phase3/motion/contract.md)と一致した。左右の上腕、前腕、手のローカル回転6組と、親のスケール・回転・位置から計算した Head、Hand.L、Fall2_End の世界位置が[試験](../../../../../experiments/player-stage-phase3/export/Tests/Editor/ExportTests.cs)の期待値に一致した。例えば左手は (−0.217483, 0.881603, 0.042818) m。

## 試験と差分

- Unity は新規・再出力の双方で実際の Bundle を読み直す。アセットが avatar だけであること、姿勢、5スキン各169骨、主テクスチャー、lilToon、85骨・2描画先・7形状の解決を確認。表示名と Portrait の描画順を 0 から 1 に変え、同じ場所・ID で変更が反映されたことを検査する。
- 個別の拒否23件は版・環境・Bundle 名・ハッシュ・カメラ6件、役割・パス・形状・親・節長10件、Animator・余分なコンポーネント・メッシュ・材質・骨・テクスチャー・シェーダー7件。予期した例外と理由を要求する。初回ログ `tests/0e70c70b065d4ed2b972f35fde53ca9c.log` で正常2件、個別23件と再出力保護5件が成功。続く `tests/56b80b22396a43b2942c316f820ad8a5` の実行で読み取り専用の Bundle も拒否した。別に [Python 試験](../../../../../experiments/player-stage-phase3/export/Tests/test_prepare.py) をレビュー側で再実行し、複製先だけに残る古い素材を消さずに準備を中止する1件が成功した。
- 初回指摘は既存 JSON の必須項目検査。`JsonUtility.FromJson` と復号済みの値の検査だけでは、例えば `camera.heightM` の欠落を有効な 0 m と区別できず、同じ ID と正しい Bundle なら既存出力を置換し得る。拒否と元ファイルの保護を確認する試験を依頼した。

## 修正後の確認

[共通の StageFormat.Parse](../../../../../packages/stage3d-format/Runtime/StageFormat.Json.cs) を既存・新規の両方に適用し、値を復号する前に必須キーの存在と型を確認する。空白やキー順は比較しない。最終試験に使った隔離先の両パッケージ、RemieExport、試験コードはリポジトリ側とハッシュ一致。隔離先の `packages-lock.json` で Unity の Newtonsoft.Json 3.2.1 を確認した。

`test.log` は保存済みの `tests/4e3e209b7841494fbeb37b26f0d68495.log` と同一。実行4回目で正常3件、拒否31件、PASS、終了値0を確認した。Python 1件も `test-prepare.log` と独立再実行で成功。先行回の件数は合計に加えていない。

- 再出力保護8件は新規素材の欠損、別 ID、使用中の JSON、読み取り専用 Bundle、壊れた Bundle、JSON 構文エラー、高さの欠落、数値の文字列化。拒否後も両ファイルのハッシュを維持した。高さの負例はそれぞれ `Missing field camera.heightM` と `Expected Single at camera.heightM`。破損試験用フォルダーには実際に高さを文字列にした JSON が残る。
- 正常3件は同じ ID で Portrait の描画順が 0 → 1 → 0。3件目は既存 JSON のカメラ項目順を入れ替え、前後に空白と改行を加えた上で再出力した。最後の Bundle は 31,093,948 バイト、SHA-256 `2e40b31fbb0fec05daa1b538ed562bca2ca77322a3e2d748fe196618ceda3ebf` がログ・JSON と一致。正式 JSON との差は `sha256` だけで、先に A・C に渡した正式2ファイルのハッシュは再試験前後で同じだった。

## 再現・裁量・残課題

Windows x64、Python 3.11、Unity 2022.3.22f1 と Windows Build Support、Phase 1 の準備済みローカル素材を使用する。[手順](../../../../../experiments/player-stage-phase3/export/README.md)に従い、隔離プロジェクトを閉じてリポジトリ直下で次を順に実行する。既存の正式出力を保持したい場合は2本目だけを実行する。

~~~powershell
.\experiments\player-stage-phase3\export\build.ps1
.\experiments\player-stage-phase3\export\test.ps1
~~~

モデル固有の制約は制作側へまとめ、出力先に別のファイルが混在する場合は上書きを避ける判断を採用。正常1件目と3件目は同設定でも Bundle のハッシュが異なる。ハッシュは各回の整合検査に使い、同一性は安定 ID と実ディレクトリで扱う。強制終了時や復元自体が失敗した際の回収、同時更新は未検証。

Wave 2 で `motion` を必須化すると、現行の検査は Wave 1 の出力をそのままでは受け付けない。再出力時に旧形式を明示的に検査して移行できるようにし、同じ場所・ID での更新を再試験する。正式 Runtime での静止画・透過は C、動作係数と収録再生は Wave 2、登録 UUID と構図の復元は A の後続確認に分ける。
