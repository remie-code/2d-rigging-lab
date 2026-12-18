# Wave 1　Remie v1.7 Knot の Windows 表示と Spout2 送信

本人向けの起動手順は [Wave 4 の Remie Live](LIVE.md) にある。[Wave 2 の顔・身体のオフライン再生](MOTION.md) と [Wave 3 の髪・ネクタイの検証](DYNAMICS.md) もそれぞれ別ビルドで動く。

独立した Unity 2022.3.22f1 の実験。制作プロジェクトを開かず、ローカルコピーからシーンを生成する。腕を下ろした静止姿勢を描画し、専用名 `RiggingLab-W1-Remie3D` で送信する。VRChat SDK、入力、物理、OBS の制御は含めない。

## 再現

Windows x64、D3D11、Unity Hub 標準パスの上記 Editor と Windows Standalone Mono、Python 3.11 と Pillow、PowerShell を使用。受信には [2D 側の probe](../player-2d-spout/native/) が必要。以下はリポジトリのルートから実行する。実験用の同名送信元が動いていない状態で開始する。

~~~powershell
# probe.exe がない場合のみ
& .\experiments\player-2d-spout\native\build.ps1

& .\experiments\player-3d-runtime\build.ps1
& .\experiments\player-3d-runtime\measure.ps1
python experiments/player-3d-runtime/check.py
~~~

- [prepare.py](prepare.py) がこの PC の制作元と旧 Player のキャッシュを読む。実験用の Unity プロジェクトを閉じてからビルドする。パスはファイル冒頭で確認できる。
- [build.ps1](build.ps1) は準備、シーン生成、64 ビット版ビルドまでを実行する。起動用ファイルは `local/build/Remie3D.exe`。単独で開くとプレビューと送信が続く。ウィンドウを閉じて終了する。
- [measure.ps1](measure.ps1) はアプリを非表示で 30 秒間実行する。30 フレーム目の保存を新規ログで検知し、[受信検査](receiver/README.md) を呼ぶ。自動終了時も送信を先に停止して描画スレッドに解放を渡す。受信結果は実行別の `receiver/out/capture-*/` に残る。アプリの初回起動時に Unity のスプラッシュが出る場合がある。
- [check.py](check.py) は原本 14 ファイルのハッシュ再照合、複製部分の検査、ビルド・直近の実行ログ、静止画の寸法・α・リボンの画素を調べる。制作時の Play Mode と今回の静止姿勢には差があるため、比較元との RGB 誤差は数値を記録する。再度表示すると比較画像は上書きされる。
- 生成物一式は Git 対象外の `local/` に置く。ソース変更はこのディレクトリ直下の [Assets](Assets/) 側で行い、再ビルドする。

## 読み込みと撮影条件

- `C:/workspace/remie/codex/astra-3d-modeling/output/experiments/remie-v15-unity-25/v31/Unity` の指定 prefab と GarmentKnot を SHA-256 で固定。Fit5 FBX、材質 5 組と画像、Idle.json、必要な meta、lilToon 2.3.2 と設定を複製する。制作シーンや制作スクリプトは取り込まない。指定 prefab の複製から VRC 用 MonoBehaviour 27 個と参照を除去する。リンク済み ID を検出した場合は準備を止める。
- Klak.Spout 2.0.6 は旧 `C:/workspace/remie/code/avator-player/apps/renderer` の `Library/PackageCache/jp.keijiro.klak.spout@849e7bca3c` が必要。外部コードや素材はリポジトリに含めない。
- [BuildWave1.cs](Assets/Editor/BuildWave1.cs) で制作時の Idle.json の軸変換と腕の補正を一度だけ適用する。白色平行光は強さ 1、回転 (30, 145, 0) 度、影なし。環境光は既定の空。Linear、Built-in、Direct3D 11。
- [Wave1Stage.cs](Assets/Wave1Stage.cs) の比較カメラは TieRoot から (0, −0.113, −0.020) m、縦 0.699 m、方位 4 度、仰角 2 度。制作時の RemieKnot.cs の index 1、最初のコマと同じ 640×764。送信用は高さ 1.30 m 中心、縦 0.94 m、正面の平行投影。透明黒に 2560² で描いた画像を [Resolve.shader](Assets/Resolve.shader) で縮小し、線形空間で RGB を α で割り戻す。1280² sRGB ARGB32 の同一テクスチャを PNG 保存と Klak の Texture 送信に使用する。keepAlpha を有効化。

## この PC での実測　2026-12-18

RTX 4070 SUPER、Windows 単体。`local/build.log` で 69,904 三角形、Tie01〜04・TieRoot の影響頂点は順に 102、92、75、82、2。Editor のシェーダー取込中に Unsupported 警告がある。単体アプリの `local/player-20261218-110913.log` では Crown、Portrait、Hair、Garment、Stride の全 5 件で lilToon supported=True、正常終了コード 0。初期試験で終了時のアクセス違反が起き、送信停止後に描画処理を待つ修正を入れた。修正後に 2 回の正常終了を確認した。

| 証拠 | 観察結果 |
|---|---|
| local/evidence/reference.png と comparison.png | 基準は制作側 knot-review/swing000.png。fixed000 は旧試作。顔、眼鏡、髪の輪郭、襟、ネクタイ、袖を同じ構図で比較。RGB 平均絶対誤差は 0.653 / 0.621 / 0.619 階調、最大は 229 / 230 / 231。細い輪郭等に局所差がある |
| local/evidence/sender.png と receiver/out/capture-99t4wlq1/report.json | DXGI 28。透明 1,075,824、中間 α 4,089、不透明 558,487。RGBA 全画素一致。上下反転した場合は 755,398 画素に差 |
| 同受信フォルダーの received-black.png と received-white.png | 白黒合成後の送受信差も 0。左右の細い髪と毛先に明らかな縁や欠けを認めず。白地では白髪との明度差が小さくなる |
| local/evidence/without-crown.png と without-stride.png | 向かって左の頬の外側に見える黒い弧は Crown を外すと眼鏡と一緒に消え、Stride を外すと残る。左上原点 (124,119) は元と Stride 除外が RGB (44,43,46)、Crown 除外は背景 (99,110,122) |

黒い弧は帽子から垂れるリボンの輪 **Grosgrain**。制作側の `output/experiments/remie-v15-portrait-06/README.md` と同階層の source/loops.py、remie-v15-unity-25/v27/src/reduce.py に経緯と Crown への統合がある。世界座標 x > 0.115 m、1.33 < y < 1.49 m の Crown 383 頂点を調べると全て Head のみが影響し、初期姿勢と今回の撮影姿勢の最大移動は 2.38×10⁻⁷ m。腕を下ろしてもこの範囲の位置は実質変わらない。次の動作検証では、頭に追従する輪と揺れる髪の前後関係を確認する。

Spout2 の実測は名前指定で別プロセスが静止画を 1 枚取り込んだ結果。frame=0 のためフレーム番号の進行、遅延、継続安定性は未確認。実 OBS 接続、本人の入力、顔や体の制御、髪とネクタイの揺れも対象外。
