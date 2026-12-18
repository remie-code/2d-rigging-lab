# Wave 2 B　動作設定の書き出しと旧モデルの更新

**独立レビュー1回目で合格。** [Wave 1 B](w1-b.md) に残した旧形式からの更新を実物で確認した。最終試験は Unity 50件、Python 1件が全件成功し、Wave 2 B の要修正差分はない。

## 設計と照合した範囲

[実施計画](../../orchestration/player-stage-phase3-plan.md)、[身体表現の契約](../../../../../experiments/player-stage-phase3/motion/contract.md)、[C との取り決め](w2-c.md)、[共通形式](../../../../../packages/stage3d-format/README.md)を参照。レビュー側では Unity を起動せず、実装と試験、隔離先のコード、正式出力、試験用出力、ビルドと試験のログを独立に照合した。以下のローカルパスは [export](../../../../../experiments/player-stage-phase3/export/) の `local/` 起点。

- [prepare.py](../../../../../experiments/player-stage-phase3/export/prepare.py) が D の [motion.json](../../../../../experiments/player-stage-phase3/motion/profile/motion.json) を隔離先の Editor 用フォルダーに複製する。[RemieExport](../../../../../experiments/player-stage-phase3/export/RemieExport.cs) が厳密な UTF-8 と `StageFormat.ParseMotion` で検査する。共通の型で身体・顔・髪・ネクタイの各値、配列長、範囲と大小関係を検査し、欠落時に既定値を補わない。
- [StageOutput](../../../../../packages/stage3d-exporter/Editor/StageOutput.cs) は新規の一式に `Parse`、置換前の既存データにだけ [ParseExisting](../../../../../packages/stage3d-format/Runtime/StageFormat.Json.cs) を適用する。後者でルートの `motion` キーが存在しない場合だけ、残りの必須キーと型を検査して旧形式と認める。明示的な null、不完全な値、未知の版は拒否する。ID と既存 Bundle のハッシュが一致してから差し替える。
- `schemaVersion = 1` のまま `motion.version = 1` を追加した。再生側に渡すのは JSON と単一 Bundle の2ファイル。動作の設定ファイル、元の録測、ライブ校正を別途渡す必要はない。

## 正式モデルの移行

`build.log` は旧 ID `remie-v1.7-garmentknot` と旧 Bundle のハッシュを確認してから同じ ID を `motion=1` で書き出し、終了値0。実ファイルから次の SHA-256 を再計算した。

| 保存場所 | Bundle のバイト数 | Bundle の SHA-256 | JSON の SHA-256 |
|---|---:|---|---|
| `wave1/model/` | 31,092,720 | `01aede3aa1c28544332f72ff9abdcf098938c3b0f4e7463d3f6460d598343e8a` | `154f342fa2cf170aa84c8fd5b51e9ef809332b2b56b5d2f0a2f347c1978949b4` |
| `model/` | 31,090,375 | `f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71` | `4a170e78559e36f7fc03a11f4880209172dc8d27538cb21ba45d828b1bd40e45` |

旧2ファイルは Wave 1 の記録と一致し、両モデルの Bundle は対応する JSON と一致した。JSON をキーごとに比較した差は `motion` と `sha256` のみ。カメラ、85骨、2描画先、7形状も維持した。

制作側の動作設定と隔離先のコピーは SHA-256 `71c0e38d1b40dc5f81276b13ea3921335ca5b11e261749bac70a3dc996941448` で一致。Python でキーと配列の添字をたどり、対応する各数値を `struct.pack("<f", value)` で単精度にして正式 JSON と照合した。身体63、顔75、髪43、ネクタイ21と版1の計203個すべてが一致。呼吸周期4.6秒、視線の縦6°・横9°、髪の振り子の長さの比率0.66・0.22、タイの4段階の長さも契約と一致した。

## 試験内容と復旧の範囲

[基本試験](../../../../../experiments/player-stage-phase3/export/Tests/Editor/ExportTests.cs) と [動作・移行試験](../../../../../experiments/player-stage-phase3/export/Tests/Editor/ExportMotionTests.cs) で次を確認した。

| 区分 | 件数 | 確認内容 |
|---|---:|---|
| 正常 | 4 | 新規、保存した旧モデルの複製を同じ場所で更新、呼吸周期と表示名・描画順の変更、JSON の空白とカメラのキー順を変えて再更新。各回に Bundle を実読込し、姿勢・5スキン・役割・全動作設定を確認 |
| 移行時の拒否 | 4 | 旧形式の通常読込、旧形式のカメラ項目欠落、明示的な null、不完全な動作設定 |
| 制作設定の拒否 | 4 | ファイル欠損、不正 UTF-8、呼吸周期の欠落、呼吸周期の文字列化 |
| モデルと設定の拒否 | 29 | Wave 1 の23件に、動作設定なし、未知の版、周期0、髪の非有限値、顔の配列長、タイの長さ順の6件を追加 |
| 既存出力の保護 | 9 | Wave 1 の8件に、既存モデルの未対応の動作設定版を追加。拒否前後で両ファイルのハッシュを照合 |

制作設定を壊す4件では各失敗後に旧2ファイルを照合する。設定のコピーを復元して同じ場所への再試行に成功し、ID と版を維持した。更新後の呼吸周期は 4.6 → 4.8 → 4.6 秒、Portrait の描画順は 0 → 1 → 0。変更時点の保存済み JSON でも、動作設定の差は呼吸周期だけだった。

この再試行は旧フォルダーを退避する前の失敗からの復旧。退避後に新フォルダーへの切り替えが失敗した場合、旧フォルダーを戻す既存分岐はコードで確認した。今回の変更は退避前の検査に限られ、切り替え途中の障害注入、復元自体の失敗、プロセス強制終了は未試験で、Wave 2 の動作設定の受け渡しとは別の残課題とする。

## 実行結果

初回の `tests/1965c5ddb2e6492282ff76628a731967.log` と共通の [StageJson](../../../../../packages/stage3d-format/Runtime/StageJson.cs) への移行後の `tests/3996d79ca09f4df2ba2a54b803feee85.log` はいずれも正常4件、拒否46件、PASS、終了値0。正式書き出し時は `StageMotionProfile` の CS0246、移行後の試験時は `StageJson` の CS0103 が最初のビルド処理で記録された。いずれも同じバッチ内で再コンパイルに成功した。後者では生成された共通 DLL にも `StageJson` と `ReadObject` を確認した。

3回目は `test.log` と `tests/2a550b55ec90411bb0f7a424b62e263d` の出力を確認。正常4件、拒否46件、PASS、終了値0で C# とシェーダーのコンパイルエラーは0件。前2回は重複集計していない。隔離先の両パッケージの C# とアセンブリ定義、制作設定用 C#、試験コード2本は作業ツリーとハッシュ一致。`test-prepare.log` とレビュー側の [Python 試験](../../../../../experiments/player-stage-phase3/export/Tests/test_prepare.py) の再実行でも、古い素材を残したまま準備を中止する1件が成功した。

試験用の新規出力、変更時点の `-revision.json` と `-corrupt/` に残る変更版 Bundle、再更新後の出力でハッシュがそれぞれログと一致した。再更新後の Bundle は 31,092,900 バイト、SHA-256 は `9d58b3f682825f1aa9dd116d63be9dd172622676b27f8d5cf9e2e5ca2de80d48`。正式モデルと旧モデルの計4ファイルは上表の値を維持した。親フォルダーと試験用出力の親に作業用の `.stage3d-*` は残っていない。

## 再現と裁量

Windows x64、Unity 2022.3.22f1 と Windows Build Support、Python 3.11、Phase 1 の準備済みローカル素材が必要。[手順](../../../../../experiments/player-stage-phase3/export/README.md)に従い、隔離プロジェクトを閉じてリポジトリ直下から順に実行する。実物での移行を再現する場合はビルド前に Wave 1 の2ファイルを `local/wave1/model/` にも保存しておく。すでにある正式出力を維持する場合は2本目だけを実行する。

~~~powershell
.\experiments\player-stage-phase3\export\build.ps1
.\experiments\player-stage-phase3\export\test.ps1
~~~

保存済みの旧出力がない環境では試験内で新規 JSON の `motion` だけを除いて旧形式を作る。今回の合格証拠は実物の旧出力を使った経路。再生成ごとの Bundle のバイト一致は前提にしない。実際の演技や透過送信、登録 UUID と構図の保持は、それぞれ C・D と後続の A の検証範囲とする。
