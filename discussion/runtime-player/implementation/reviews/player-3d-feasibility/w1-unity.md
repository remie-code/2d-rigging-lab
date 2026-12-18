# Wave 1　Remie v1.7 Knot の Windows 表示と Spout2 受信の独立レビュー

2026-12-18　ループ 1 / 5　**合格**。Windows 単体で描いた Remie の静止画を、別プロセスが名前指定で受信した。1280×1280 の全画素で RGBA が一致した。制作時と同じ構図でも顔、髪、衣装、ネクタイの結び目を確認できた。実 OBS での合成と動作時の品質は未評価。

## 設計適合

[Wave 1 の条件](../../orchestration/player-3d-feasibility-plan.md)、[全体計画](../../orchestration/player-stage-roadmap.md)、[検証範囲](../../../architecture/player-feasibility-scope.md)、[Stage の境界](../../../architecture/stage-and-runtime-boundaries.md)、[旧 Player の責務](../../../research/avatar-player-responsibilities.md) に照らして、[実験フォルダー](../../../../../experiments/player-3d-runtime/) の新規 14 ファイルと [2D 側の受信 CLI](../../../../../experiments/player-2d-spout/native/probe.cpp) を確認した。以下の相対パスはこの 3D 実験フォルダーを基準とする。

| 条件 | 確認結果 |
| --- | --- |
| 原本と実験の分離 | `prepare.py` は v31/Unity から選んだ素材を `local/Unity` へ複製する。制作元 14 ファイルの SHA-256 が準備時と再照合時で一致。指定 prefab と GarmentKnot はコードでもハッシュを固定し、複製した GarmentKnot は原本とバイト一致。複製した prefab は MonoBehaviour 27 件と参照を除去した内容に一致し、公開 ID を含まない。実験用 Assets 内のシーンは新規の Wave1.unity のみ。制作シーンを開いたり書き換えたりする経路は見当たらず、リンク済みシーンの更新日時も実験前。 |
| 再生に必要な構成 | `Assets/Editor/BuildWave1.cs` が 5 メッシュ、69,904 三角形、lilToon と各テクスチャ、GarmentKnot の参照を検査。`local/build.log` で Tie01〜04、TieRoot の影響頂点数は順に 102、92、75、82、2。実験ソース 3 ファイルはビルド用 Assets の複製とバイト一致。 |
| 単体の描画と終了 | Unity 2022.3.22f1、Windows x64、RTX 4070 SUPER、Direct3D 11、Linear。ビルド中のライセンス認証の初期エラー後に権利解決とビルド成功を記録。Editor の Shader Unsupported 警告はあるが、`local/player-20261218-110913.log` で全 5 件の lilToon が supported=True。初期 2 回の RenderTexture 解放警告は送信停止後に描画を待つ変更後の 110723 と 110913 のログにはなく、両方で sender closed を確認。終了コード 0 は実装担当の実行報告による。 |
| 透過出力と受信 | `Assets/Wave1Stage.cs` が Klak.Spout 2.0.6 へ keepAlpha を指定。送信名は `RiggingLab-W1-Remie3D`。受信 CLI は送信者の実名を検査し、D3D11 テクスチャを行ごとに読み出す。受信側への入力は送信名、出力パス、待ち時間のみ。 |
| 既存環境と生成物 | Git の除外規則を実ファイルで検査し、`local/` 以下の制作素材、Unity プロジェクト、ビルド、証跡と `receiver/out/` 以下の実測データは対象外。既存 Player、VRChat、OBS、UDP 49983 を起動・操作する処理はない。 |

## テスト適合と実測

独立レビューでは既存の実機試験の画像、ログ、受信生データを検査した。Unity の再ビルドや再送信は行っていない。`python -B receiver/test_verify.py -v` は **8 件中 8 件合格**。ストレート α、上下反転、α のみ・RGB のみの誤差、上下対称、全不透明、データ不足・送信元違い、受信失敗時の旧画像流用を検査した。`check.py` の出力書き込みだけを抑止して再実行し、既存の `local/evidence/check.json` と結果が一致した。

- **受信**　`receiver/out/capture-99t4wlq1/` の `probe.log` と `report.json` は DXGI 28、frame=0。`received.rgba` 6,553,600 バイトを `local/evidence/sender.png` の展開値と直接比較し、差は 0。同フォルダーの送受信 PNG も一致。上下反転時の差は 755,398 画素。透明 1,075,824、中間 α 4,089、不透明 558,487 画素。
- **白黒背景**　送信 PNG の α をマスクにして別途合成し、受信側の `received-black.png`、`received-white.png` と全画素一致。左右に伸びる髪や細い毛先に目立つ異色の縁や欠けは見当たらない。白地では白い髪との明度差が小さい。
- **制作時との比較**　`local/evidence/reference.png` は v31 の `knot-review/swing000.png` とバイト一致。制作側の `Remie17Knot/Editor/RemieKnot.cs` の姿勢と index 1、f=60 の撮影条件を照合。`comparison.png` と同じ 640×764 で目、眼鏡、髪の外形、襟、袖、ネクタイの位置を目視比較した。RGB 平均絶対誤差は 0.653、0.621、0.619 階調。最大差は 229、230、231 で、細い輪郭に局所差が残る。制作側は Play Mode、今回は静止姿勢であり、全画素一致を要求するのは送受信間に限る。

## 黒い弧と次の動作検証

向かって左の髪の奥に見える黒い弧は、帽子から垂れる **Grosgrain のリボンの輪** と判断した。制作側の `output/experiments/remie-v15-portrait-06/README.md` 9 行目が意図を説明し、`remie-v15-unity-25/v27/src/reduce.py` 29 行目が Grosgrain を Crown にまとめている。`local/evidence/without-stride.png` は比較画像とバイト一致し、`without-crown.png` では輪と眼鏡が消える。左上原点 (124,119) は制作画像、比較画像、Stride 除外で RGB (44,43,46)、Crown 除外で背景色 (99,110,122) となった。

`InspectRibbon` が調べた世界座標 x > 0.115 m、1.33 < y < 1.49 m の Crown 383 頂点は Head のみにウェイトがある。初期姿勢と腕を下ろした姿勢の最大変位は 2.38×10⁻⁷ m。この範囲は頭の姿勢に追従する。Wave 2 では頭の回転、前傾、復帰に対する輪の位置、Wave 3 では揺れる髪との重なりや貫通を確認する。動作時の見え方は今回の比較から確定できない。

## 再現手順

Windows x64、Unity 2022.3.22f1 と Windows Standalone Mono、Python 3.11、Pillow 12.1.1 を使用。[実験手順](../../../../../experiments/player-3d-runtime/README.md) の制作元と旧 Player のパッケージキャッシュ、[受信機のビルド環境](../../../../../experiments/player-2d-spout/native/README.md) が必要。実験用の同名送信元を閉じ、リポジトリ直下から順に実行する。再測定時は比較画像とビルドログが上書きされ、受信結果には新しいフォルダーが割り当てられる。

~~~powershell
python -B experiments/player-3d-runtime/receiver/test_verify.py -v
# probe.exe がない場合だけ実行
& .\experiments\player-2d-spout\native\build.ps1
& .\experiments\player-3d-runtime\build.ps1
& .\experiments\player-3d-runtime\measure.ps1
python -B experiments/player-3d-runtime/check.py
~~~

## 裁量判断・差分・残課題

- Wave 1 の必須条件に対する要修正差分はなし。姿勢は Idle.json と制作時の腕補正で固定した。比較用と送信用のカメラを分け、送信は正面の平行投影で高さ 1.30 m を中心に縦 0.94 m を収める。透明黒の 2560² から 1280² へ縮小し、線形空間で RGB を α で割り戻す方式を採用した。
- **統合前に α の扱いをそろえる。** [2D の送信](../../../../../experiments/player-2d-spout/README.md) は乗算済み、3D はストレート α。両方とも DXGI 28 だが合成式が異なる。共通出力では同じ OBS 設定で白黒両背景の髪先を再確認する。
- Unity の保存は 30 フレーム目。受信 CLI は接続後 100 ms 以上待ち、新規フレーム通知を条件に取り込んだ。受信カウンターは 0 で、同じフレーム番号や連続更新の証明には使えない。遅延、再接続、長時間の安定性、Spout のアクティブ送信元を追う他アプリへの影響、実 OBS は未検証。本人入力による自然さの評価も後続に残る。
