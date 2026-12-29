# RTMW の C++ DirectML 移植試験（W0 A）

[製品計画](../../discussion/runtime-player/implementation/orchestration/hand-tracking-product-plan.md) の観測部分。Windows x64 のオフライン比較専用。カメラ、UDP、個人録画、MediaPipe、プレイヤーは使用しない。

## 再現

- 隣の worktree `../hand-tracking` を実験版 4f3990d4878dd3a3721faf06560ed1730547f8ef に固定する。既存の B/gpu/venv（tracking/requirements-rtmw.txt）、B にある検証済み rtmw.zip と公開 JPEG 3 枚を読み取り専用で使う。probe.asset が入力の SHA-256 を照合する。新しい重みの取得や配布は含まない。
- Visual Studio 2022 Build Tools の x64 C++ と Windows SDK、実験と同じ DXGI 名の RTX 4070 SUPER を使う。実験時のアダプターを固定して比較するため、別の GPU では停止する。
- 外部の新規フォルダー C:\workspace\remie\private\hand-tracking\product\A を本人所有、継承なし、本人・Administrators・SYSTEM だけにフルコントロール（OI、CI）で作成する。そこへ NuGet の [Microsoft.ML.OnnxRuntime.DirectML 1.22.0](https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/1.22.0/microsoft.ml.onnxruntime.directml.1.22.0.nupkg) を ort.zip、[Microsoft.AI.DirectML 1.15.4](https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/1.15.4/microsoft.ai.directml.1.15.4.nupkg) を dml.zip として置く。既存の展開先を再利用する場合は同じアーカイブから展開した未変更のものに限る。
- 製品 worktree 直下で PowerShell から `./experiments/hand-tracking-native/verify.ps1` を実行。参照版・ACL・アーカイブのハッシュを確認して未展開分を展開し、ビルドと比較を順に行う。`-CheckOnly` は展開まで。GPU 計測中は他の負荷試験を止める。build.cmd と compare.py は内部処理であり、ACL 確認は verify.ps1 が担う。
- 証跡は専用領域の result.json、同ファイルが参照する native_*.json、python_*.json、dependents.txt。result.json は成功時に置き換わる。前回結果が存在しても今回の終了コードが非ゼロなら失敗。RGB、重みと点列はパイプとメモリだけで渡す。

## 合否と測定範囲

実験の live.py、hybrid_load.py、directml.py の設定に合わせ、両側で逐次実行、メモリパターンなし、intra-op 4、スピンなしとする。モデルの最初の黒画像だけプロファイルし、実験版 directml.placement で DirectML の畳み込みが確認できなければ失敗。部分的な CPU 割当は演算名とカーネル件数を記録する。CPU のみで続行しない。

比較対象は黒、公開画像の 720p リサイズ、奇数寸法の疑似乱数、公開画像 3 枚。RGB uint8 から全画面を余白込みで 192×256 に変換し、正規化した NCHW float32 を実験版 probe.rtmw_result の session.run 入力に対して完全一致で照合する。SimCC の 133 点から同じ probe.sides で抽出する両腕 6 点・指を含む両手 42 点を比較。欠測（score が正でない場合）は一致、座標の許容誤差は 0.000001 px、score は 0.00001。visible は正の score の件数であり、黒画像も含めて手の存在判定や挙手判定ではない。

静止画 1 枚の 720p RGB を用い、それぞれ 10 回の追加ウォームアップ後に連続 100 回を測る。C++ 終了後に Python を開始。変換、同期 Run、復号、合計のミリ秒の中央値・95 パーセンタイルを記録する。Python の Run には配列の連続化などバインディングの費用、復号には辞書化と腕・手の抽出を含む。C++ は 133 点の数値配列まで。NuGet と Python wheel でライブラリの版は揃えたがバイナリは別ビルド。言語の単独効果、持続負荷や配信中の遅延を示す試験ではない。

## 採用判断の範囲

この入力条件での次段候補は C++。OpenCV や Python のランタイムを製品に同梱せずに RGB 以降を処理できる。ビルドでは ORT のヘッダーと import library、DirectML.h を使用し、実行場所に x64 の onnxruntime.dll、onnxruntime_providers_shared.dll、DirectML.dll を配置する。後者のうち providers_shared は NuGet 同梱分で、直接依存の有無は dumpbin の出力で区別する。MSVC x64 ランタイムと Windows の D3D12、DXGI、DXCore 等も必要。初期環境の起動試験、再配布条件とモデル入手の判断は別途必要。

検証開始点は密に並ぶ上から下への RGB 画像。カメラ取得の候補は Windows Media Foundation。実機については本人による開始後に EMEET C960 の機器識別・交渉できる形式とフレーム間隔、ストライド・上下方向・色変換・反転、占有・抜き差し・再接続・解放、取得時刻と内部遅延の確認が必要。今回の比較には取得・色変換、30fps 制御、観測安定化、通信・描画は含まない。
