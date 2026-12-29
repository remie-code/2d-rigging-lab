# Windows x64 用の手の推定子をビルドする

Player に組み込むファイルは `release/hand-tracking` の 10 点だけ。製品の起動・ビルドに実験 worktree、Python、録画、モデルは不要。手の推論を使用する場合は別途、本人が使用条件を確認した対象の重みが必要になる。

## 準備

Windows x64、PowerShell 7、Visual Studio 2022 Build Tools（C++ x64 ツール、Windows SDK、vswhere）を用意する。次の公式 NuGet アーカイブをローカルに保存する。スクリプトによる自動取得は行わない。

| パッケージ | SHA-256 |
| --- | --- |
| [Microsoft.ML.OnnxRuntime.DirectML 1.22.0](https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/1.22.0/microsoft.ml.onnxruntime.directml.1.22.0.nupkg) | `29f9872d786236b79aa83f94482f3a17c14297e4833768d6d0ed4883ee732e60` |
| [Microsoft.AI.DirectML 1.15.4](https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/1.15.4/microsoft.ai.directml.1.15.4.nupkg) | `4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9` |

## クリーンビルドと組み込み

リポジトリ直下から実行する。例の入力 2 件と新規出力先は手元のパスに置き換える。既存の出力先は使用できない。

~~~powershell
$dest = 'C:\build\hand-release-001'
$packages = 'C:\packages'
$native = '.\apps\hand-tracking-native'
& "$native\build-release.ps1" -OutputRoot $dest -OrtPackage "$packages\microsoft.ml.onnxruntime.directml.1.22.0.nupkg" -DmlPackage "$packages\microsoft.ai.directml.1.15.4.nupkg"
$env:HAND_TRACKING_RELEASE_DIR = Join-Path $dest 'release\hand-tracking'
& "$native\test-release.ps1" -Stage $env:HAND_TRACKING_RELEASE_DIR
~~~

ビルドはアーカイブのハッシュをコピー前後で照合し、新しい build ディレクトリで展開・コンパイルする。`build/dependents.txt` に dumpbin の依存一覧を残す。出力検査では下表の構成と [固定した 9 件のハッシュ](release-sha256.json) を照合する。PATH を Windows のみに絞って `--list` を実行し、機器を開かず配列応答を検査する。空配列も有効。rtmw-camera.exe はツールチェーン等で変わるため、ビルドごとの同一性確認には `Get-FileHash "$env:HAND_TRACKING_RELEASE_DIR\rtmw-camera.exe"` を使う。

| 配置内容 | 点数 |
| --- | ---: |
| rtmw-camera.exe | 1 |
| onnxruntime.dll、onnxruntime_providers_shared.dll、DirectML.dll | 3 |
| notices/onnxruntime の LICENSE、ThirdPartyNotices.txt、Privacy.md | 3 |
| notices/directml の LICENSE.txt、LICENSE-CODE.txt、ThirdPartyNotices.txt | 3 |

同じシェルで Runtime Player のパッケージ作成を実行する。[Player の配置検査](../runtime-player/scripts/check-hand-resources.mjs) が前後で照合し、resources/hand-tracking に組み込む。配布用複製を検査するときは、そのディレクトリを `test-release.ps1 -Stage` に指定する。ビルド中間物、ヘッダー、デバッグ DLL、試験用実行ファイル、重みを含めない。

## 実行時の前提と留保

- Windows x64 の Media Foundation、WIC、Direct3D 12、DXGI、DXCore、対応するハードウェアとドライバを使用する。MSVC x64 ランタイムはシステムに導入しておく。テスト機では MSVCP140、MSVCP140_1、VCRUNTIME140、VCRUNTIME140_1 の DLL に依存する。これらの再頒布可能パッケージを本手順でインストール・同梱することはない。
- モデルは製品版 Player の共通データディレクトリの `hand-tracking/end2end.onnx`。モデルの SHA-256 は `68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76`。未配置・不一致や GPU 初期化失敗時は手の推論を開始できない。ファイルの同一性確認から利用許諾を判断しない。入手・収益化・再配布の留保は [利用条件の確認](../../discussion/runtime-player/implementation/reviews/hand-tracking-product/w0-d.md) を参照。
- DirectML は Windows 用アプリに組み込む構成とし、DLL 単体を別途提供しない。DirectML のバイナリに LICENSE-CODE.txt だけを適用しない。付随する全通知を元の状態で維持する。
- ORT 環境の初期化後に DisableTelemetryEvents を呼び、失敗時は推論を開始しない。ORT の Privacy.md と DirectML の LICENSE.txt 第 2 節には利用情報収集に関する記載がある。この API の呼び出しで Windows や他の依存物を含むすべての通信停止を保証することはできない。公開時の利用条件・プライバシー表示は別途確認する。

## 任意の推論確認

許可済みのモデルと、固定された公開画像 woman_hands.jpg が既にある場合だけ、実機を開かずに DirectML で両手の検出を検査できる。

~~~powershell
& "$native\test-inference.ps1" -OutputRoot $dest -Model 'C:\private\end2end.onnx' -PublicImage 'C:\fixtures\woman_hands.jpg'
~~~

外部の build/smoke に検査用 CLI をリンクする。製品ビルドと同じ observation.obj、track.obj、rtmw.obj を使い、カメラ部分を 1 枚の RGB 入力に置き換える。入力とモデルをハッシュ照合し、入力転送とプロセスの終了に各 30 秒の上限を設ける。生成した推定点は保存しない。実カメラの取得や長時間負荷はこの検査に含まれない。
