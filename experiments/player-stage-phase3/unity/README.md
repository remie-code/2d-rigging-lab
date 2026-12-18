# Phase 3 Wave 0　外部 AssetBundle の往復

[実施計画](../../../discussion/runtime-player/implementation/orchestration/player-stage-phase3-plan.md)の B・C 境界を、Remie v1.7 Knot で確認する。Windows x64、Unity 2022.3.22f1 の Standalone Mono、Built-in、D3D11、Linear に固定。制作原本を開かず、[Phase 1](../../player-3d-runtime/README.md) で準備済みの `local/Unity` を読み取る。実素材、パッケージ、生成プロジェクト、実行ファイル、ログ、画像はすべて Git 対象外の `local/` に置く。

## 再現

この PC の Unity Hub 標準パス、PowerShell、Python 3.11、Pillow と NumPy を使用。両方の検証用プロジェクトを閉じてリポジトリのルートから順に実行する。

~~~powershell
.\experiments\player-stage-phase3\unity\build.ps1
.\experiments\player-stage-phase3\unity\test.ps1
~~~

- [prepare.py](prepare.py) が `local/Export` に Phase 1 のスクリプト除去済み Prefab、メッシュ、材質、テクスチャ、Idle、lilToon 2.3.2 と設定を複製する。[書き出し](Export/Editor/ExportProof.cs) は Phase 1 の静止姿勢を適用し、スクリプトや外部 Bundle 依存がないことを確認する。
- 渡すのは `local/model/avatar.bundle` と UTF-8 の `local/model/model.stage3d.json` のみ。[StageModel.cs](StageModel.cs) の schemaVersion 1、modelId、displayName、unityVersion、target、bundle、asset、sha256 を使う。唯一のアセット名は `avatar`。Unity が生成するマニフェストは作業フォルダー `local/bundles/` に留める。
- [別プロジェクト](Player/Editor/PlayerProof.cs) の `local/Player` にモデルや lilToon パッケージを入れず、空シーンを `local/build/BundleProof.exe` にビルドする。[実行時](Player/BundleProbe.cs) に `-stageModel` で渡された JSON を検査し、同じディレクトリの Bundle をロードする。製品名は Stage3BundlePlayer、会社名は RiggingLabStage3Proof。入力、送信、OBS 操作は行わない。
- 個別ビルドには `build.ps1 -Role Export` または `build.ps1 -Role Player` を使う。ログは `local/build-Export.log` と `local/build-Player.log`。
- [test.ps1](test.ps1) は SHA-256 だけを変えた一時 JSON で同じ exe の読込前の拒否と終了コード 1 を確認し、JSON を片付ける。次に正規ファイルで実行し、終了コード 0 と新しい画像を確認する。`local/bad-hash.log` と `local/probe.log` に記録する。再実行でログと画像は上書きされる。
- [check.py](check.py) はファイル構成、ハッシュ、5 材質、α の 3 区分、姿勢変更と復元を検査する。Phase 1 の `local/evidence/sender.png` がある場合は同じ構図の差も検査する。この画像を用意しない場合、比較結果の phase1 欄は省略される。

## 2026-12-18 の実機結果

RTX 4070 SUPER で 2 回ビルド・実行し、Bundle の SHA-256 と `local/evidence/report.json` が一致した。31,092,968 バイト。初回の Editor 取り込みでは一部のシェーダーに Unsupported 警告あり。実行時は Crown、Garment、Hair、Portrait、Stride がすべて lilToon supported=True で各 169 骨の参照あり。SHA-256 不一致の負例は `Bundle hash mismatch` で拒否した。

Phase 1 と同じ正面平行投影、中心高 1.30 m、縦 0.94 m。透明黒に 2560² で描き、Phase 1 の Resolve.shader でストレート α の 1280² に縮小した。比較は `local/evidence/rest.png` を基準に RGBA のいずれかの値が変わった画素を数える。

| 比較先 | 変更画素 | いずれかの差が 16 以上 |
|---|---:|---:|
| head.png　Head をワールド Z 軸回りに 15 度 | 310,435 | 222,648 |
| face.png　頭を戻し Blink と Mouth_A を各 100 | 10,672 | 5,057 |
| restored.png　表情も戻した状態 | 0 | 0 |
| Phase 1 sender.png | 24,150 | 5 |

透明 1,075,824、中間 α 4,089、不透明 558,487。Phase 1 との平均絶対差は RGBA 順に 0.00904 / 0.00861 / 0.00950 / 0 階調、最大差 32。今回は既知の一体のローカル実証。別モデルへの対応、一般の入力に対する安全性、連続描画の負荷と配信出力は未検証。
