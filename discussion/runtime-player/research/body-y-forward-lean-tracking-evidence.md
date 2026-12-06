# 「身を乗り出す」Body Y を、顔トラッキングの何で動かせるか

2026-12-06、シルフ調査。対象は配信者が操作する Tracking Host と、白黒・赤目モデル `second-rigging-6-sol`。顔がこちらへ出て、腰の移動は小さく、顎の下に首元が隠れる姿はモデルで制作済み。ここで調べたのは、その姿勢をいつ・どこまで出すかを決める入力である。

**頭がカメラに近づいた量はすでに受信できる。** 正面、カメラに近い姿勢、遠い姿勢で、頭位置の Z はそれぞれ −0.725、−0.468、−1.038 だった。Player には近い側を正とする校正処理もある。現在この値が駆動するのは Stage 全体の拡縮で、顔トラッキングからモデルの Body Y を自動駆動するスロットは未実装。今回の造形は Body Y の負側にある。

## 実際に Player まで届くもの

| 段階 | 現行の挙動 |
|---|---|
| 受信 | Tracking Host が iFacialMocap の UDP を受信する。各フレームには顔の表情値、頭の回転 XYZ と位置 XYZ、左右それぞれの眼球の回転 XYZ が入りうる。受信契約には腰・胸・肩の座標や関節角はない。 |
| 解釈 | パーサは `=head#回転X,回転Y,回転Z,位置X,位置Y,位置Z` を分解する。`head#` も受け付け、表情値の区切りは `-` と `&` に対応する。正規化後の `TrackingFrame` では表情値は 0～1、頭と目の回転は度、頭位置は `head.positionRaw` のまま。受信時に位置を平滑化したり、センチメートルへ換算したりする処理はない。 |
| 姿勢の基準 | 遠近校正は正面に対して「Move closer」「Move farther」で位置 Z の差を取り、近・遠の符号を学ぶ。校正済みの場合、セッションの正面位置を優先し、なければプロファイルの正面位置を使う。各側の可動範囲で割って −1～+1 に収め、近づく側が正になる。初期の暫定プロファイルは頭位置校正を持たず、近遠校正や現フレームの頭位置が欠ければ結果は `null`。 |
| モデルへの出力 | 選択中の入力プロファイルと Runtime Export、最新の TrackingFrame からスロットごとにモデルのパラメータ値を作る。体は Body X が頭の左右向き、Body Z が頭の傾きと頭位置の左右移動を使う。いずれもスロットの強さ・反転と Body Follow の平滑化に対応し、既定の平滑化係数は 0.75。自動割当は定義済みスロットを走査するため、export に Body Y という入力があっても遠近用のスロットは増えない。 |
| Stage への出力 | Stage Motion が有効なら、同じ頭位置から左右移動と遠近を求める。遠近はデッドゾーン、強さ、上限、時間に応じた追従を通り、Stage の `zoomScale` に掛かる。既定は無効。モデルに作った顎・喉・襟の重なりを動かすには、モデルパラメータ側に値が必要になる。 |

受信の根拠は [Tracking Host の役割](../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)、[UDP receiver](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-udp-receiver.ts)、[パーサ](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-frame-parser.ts)、[正規化](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-normalizer.ts)、[最新フレーム保持](../../../apps/runtime-player/src/main/input-session-state.ts)。

校正・駆動の根拠は [近遠校正](../../../apps/runtime-player/src/main/input-profiles/input-profile-calibration-session.ts)、[初期プロファイル](../../../apps/runtime-player/src/main/input-profiles/input-profile-defaults.ts)、[奥行きの正規化](../../../apps/runtime-player/src/main/input-profiles/input-profile-head-position-normalization.ts)、[スロット定義](../../../apps/runtime-player/src/main/live-mapping/semantic-slot-definitions.ts)、[自動割当](../../../apps/runtime-player/src/main/live-mapping/runtime-export-auto-mapping.ts)、[トラッキングからパラメータへの変換](../../../apps/runtime-player/src/main/live-mapping/runtime-parameter-frame.ts)、[ライブ出力](../../../apps/runtime-player/src/main/model-mapping-bridge-handlers.ts)、[Stage 入力](../../../apps/runtime-player/src/main/stage-motion/stage-motion-runtime.ts)、[Stage の変換](../../../apps/runtime-player/src/main/stage-motion/stage-motion-transform.ts)、[Stage 既定設定](../../../apps/runtime-player/src/main/window-state/window-state-stage-motion-settings.ts)。

## 過去の実録で見分けられること

下表は [test_data/iFaceMocap](../../../test_data/iFaceMocap/) 直下の7ファイルを読み直した結果。2026-06-22 に Player が UDP 受信中に採った、各姿勢につき一枚の診断スナップショット。各 JSON の `diagnostics.parsedFrame.headPositionRaw` と `headRotationEulerDeg` を小数第3位まで示す。全件で正規化後の `diagnostics.trackingFrame.head` と一致し、パーサの破損区間数は0。各ファイルの累積受信数や推定約58～60 FPSは、姿勢の時系列が保存されたことを意味しない。

| 記録 | 頭位置 X | 頭位置 Y | 頭位置 Z | 頭回転 X（度） | 頭回転 Y（度） | 頭回転 Z（度） |
|---|---:|---:|---:|---:|---:|---:|
| 01 正面 | 0.048 | 0.068 | −0.725 | 0.627 | 2.204 | −0.119 |
| 02 頭を左 | −0.015 | 0.046 | −0.710 | 5.342 | −7.590 | 27.708 |
| 03 頭を右 | 0.071 | 0.056 | −0.790 | 3.530 | 11.719 | −25.247 |
| 04 体を左 | −0.184 | 0.027 | −0.702 | 2.063 | −7.745 | 22.170 |
| 05 体を右 | 0.335 | 0.020 | −0.771 | 3.624 | 7.269 | −36.246 |
| 06 近い | 0.032 | 0.010 | −0.468 | 3.107 | −3.882 | −1.224 |
| 07 遠い | 0.015 | 0.082 | −1.038 | −9.569 | −1.959 | 2.264 |

正面を引いた位置 Z の差は、接近で **+0.257**、遠方で **−0.312**。左・右の4姿勢の差は −0.064～+0.024 だった。近い姿勢の頭回転 X は正面から約 +2.48 度で、左右の姿勢でも同程度かそれ以上に動く。この記録は、目線を合わせたまま近づく表現に頭位置 Z をまず試す根拠になる。数値はカメラ設置と姿勢に依存する raw 値で、絶対距離・単位・他環境の閾値は決定できない。左右のファイル名も動作ラベルであり、各軸を単独操作した測定ではない。

7件とも左右眼球の回転と、パーサ上54個の名前付き表情等の値を含む。[vowels/](../../../test_data/iFaceMocap/vowels/) の母音・中立各1.5秒は89～93サンプルから得た表情値の要約と短縮した raw 見本で、近づき方を時系列で評価する資料には使えない。今回はテストコードの生成フレームを測定根拠にしていない。

## 動かす先と、次に一度だけ確かめたいこと

モデル作者の [workspace のキー](C:/workspace/remie/rigging/second-rigging-6-sol/workspace/model/keyforms.json) では、Body Y の17組が頬・顎、眼と眼鏡、帽子、髪、喉、襟、上衣、袖、スカート、立ち姿、尻尾を動かす。10組が −10／−5／0、7組が −10／0。今回のモデルで最初に試す向きは「正面で0、近づくほど負、最も乗り出したところで −10」。遠ざかった側の演技と強さ・追従速度は未決である。

2026-12-06 確認時、[作業モデル](C:/workspace/remie/rigging/second-rigging-6-sol/workspace/manifest.json) は revision 2240。同じリポジトリ直下の [runtime-export](C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export/runtime-export.json) は revision 2149 由来で、[出力済みモデル](C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export/runtime/model.json) の入力一覧には Body Y（−10～+10、中立0）があったが、116組のキーのうち Body Y 用は0組。この置き場所を実機で使う場合は今回のキーを含む export に更新する必要がある。現在起動中の Player の読み込み先は今回の調査対象外。

**頭位置から確かめられるのは「顔が近づいた」ことまで。** 腰を残す演技の見え方はモデル側で作れる。一方、操作者自身が腰を残したか、椅子ごと前へ移ったかはこの入力からは区別できない。顔を向けたままの接近を頭の回転角に結びつけると、ただ下を向いたときにも発火する可能性がある。

実機ではカメラを固定し、一度正面を取り、①腰を残して目を合わせたまま寄って戻る、②その場でうなずく、③椅子ごと前へ移る、を続けて短く記録したい。まず Stage の拡縮を切り、頭位置 Z・頭回転 X とモデルの顎／喉／腰を見比べる。①で自然に出て戻り、②で目立って出なければ、頭位置 Z 単独で試す理由になる。③で同じ演技が出ることを許容できるか、既存の Stage 拡縮も併用したいかは、見え方を踏まえて相談する。
