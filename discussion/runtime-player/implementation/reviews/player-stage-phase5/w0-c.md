# Wave 0 C　入力と身体

[計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[画面案](../../../screens/player-stage-phase5/_map.md) の main / tracking / motion / partner と照合。以下の TypeScript は `apps/runtime-player/src`、Unity は `apps/player-3d/Unity/Assets/Stage` 基準。

**独立レビュー2回目で設計合格。** Gnomeの調査とReview-Sylphの独立照合を経て、本人校正と一時既定の違い、UDP競合・開始中の停止、旧Unityとの混在、再生と実通信を区別した検証条件を反映した。

## 既存操作の移行

| 入口 | 引き継ぐ操作と例外 |
|---|---|
| 本人の小窓 | iFacialMocap の停止・開始・再試行、受信待ち／実受信とFPS／途絶／失敗、手動の正面合わせ。UDP受信と有効な追跡を区別し、正面合わせ不可の理由を示す。方向は設定窓だけ。 |
| 本人のトラッキング | `control/input-page.tsx` のUDPポート、任意のiPhoneホスト、ローカルIP・送信元、接続操作に起動時受信・2D/3D共通の左右反転を追加。保存プロファイル選択、一時既定、読込警告、再取得を維持。2Dは今回の正面、全体／不足のみ／頭位置の左右・前後の部分再校正、進捗・命名・記録・次へ・保存・取消。前後は左右校正が前提。3Dは保存プロファイル別の正面、一時利用時はセッション限り。追跡無効・校正失敗時は前値を保ち、読取失敗を上書きしない。 |
| 本人2Dの表情・体 | `control/mapping-page.tsx` の準備状態、モデル・入力・校正への導線、割当先と未割当、個別有効・反転・強さ、母音、体の遅れ、体Zの回転と位置別の反転・強さ、自動割当へ戻す。`stage-motion-panel.tsx` の有効、水平追従・奥行倍率の各強さ／上限／個別反転、不感帯、反応、奥行校正への導線もここに置く。 |
| 両役2Dの揺れもの | `control/dynamics-tune-page.tsx` の部位別有効、出力・長さ・上限・減衰・重力、入力と出力の確認、部位初期化。未読込と対象なしを区別。3Dで2D用調整は出さない。 |
| 相方のふだんの仕草・口の動き | `control/physiology-page.tsx` の瞬き4項目、視線3、頭2、姿勢2、Stage Presence 有効・強さ、発話の明瞭さ。両端を言葉で示し、項目群ごとに初期化。相方に受信・校正・割当・方向は出さない。 |

部位を選び同じ位置で調整し、長い一覧と校正詳細だけをスクロール。保存中／警告／失敗を維持し、割当・物理・自律の保存を再試行できる。W2に `control/motion/index.ts` から TrackingStrip、W3に TrackingPage と MotionPage をAへ提供。Aは窓・役割の再取得、Bはモデル選択とモデル内差分、Dは構図・入力診断とコピーを担当。旧Live画面は移植とルート切替後に整理。

## 受信と窓の境界

Aが起動時の構成直後に `void inputSubsystem.startAutoReceive?.()` を一度呼ぶ。Cは `main/role-composition/input-subsystem.ts` と `main/controllers/tracking` で本人のスロットに限り起動設定、方向、UDPポートと任意ホストを保存。未設定時は自動受信ON、方向ON、49983、ホスト空。破損時は自動開始と上書きを控え再読込。受信設定の変更は次回開始から。ホスト指定時の開始要求の成否とUDP待受は分ける。

既存の `input-bridge-handlers.ts` の世代管理を設定読込・開始中の手動操作と終了まで拡張。停止後はその起動中に自動再開しない。明示再試行は可。W1でON/OFF、読込・保存失敗、停止中の窓再表示／モデル交換、遅延開始、終了時の保存と解放を試す。受信機の現行 `reuseAddr: true` は二重待受の恐れがあるため、専用ポートの実UDP競合と解放・再開、bind途中停止でPromiseが残らないことも確認する。

Aの `assertControlSender`、`sendControlEvent` をCの入力・プロファイル・割当・物理・自律へ適用。両窓で受信状態・開始停止・正面合わせを共有。新規 `inputPreferences` 更新は設定窓限定、旧調整と診断コピーもW3で設定窓限定。通知と初期取得の順序逆転、閉じた窓、送信元偽装、遅延した古い操作、診断頻度を検査。

## 同じ入力で左右を揃える

[Phase 4の隔離複製](../player-stage-phase4/w2-c.md)を [approvedSource と readPlan](../../../../../experiments/player-stage-phase4/verify/runtime/guard.mjs) で再照合し、108件の一覧ハッシュと有効プロファイルを確認。本人の2D r2242は下表の各割当が有効、体Zの両成分を含め個別反転なし、Stage Motion有効・水平反転なし。両まばたきの反転は開閉用。[正値の意味](../../../../../packages/package-format/src/parameter-presets.ts) と `Runtime/StageRenderer.cs` の正面カメラ（画面右は世界−X）から得た予測を示す。

| 画面右／時計回りへ寄与する差分 | 本人2Dの学習方向 | 現行Unity |
|---|---|---|
| 顔と体の向き | 頭＋Y | 頭−Y |
| 顔と体の傾き | 頭−Z | 頭＋Z |
| 視線 | 両眼平均＋Y | 両眼平均−Y |
| 横移動・体の追従 | 位置＋X | 位置−X |

- **初期ONで従来2Dを維持**。OFF時は `main/models/two-d/mapping/runtime-parameter-frame.ts` の校正後・共通resolver前で head-horizontal、head-tilt、gaze-horizontal、body-x、body-z のみ符号を変える。体Zは個別設定で回転と位置を合成済み。Dが `stage-output.ts` に `getMotionMirror` を接続し、Cが `stage-motion-runtime.ts` で本人の正規化済み横入力だけを同様に扱う。個別反転・非対称な可動域・上下・奥行・手動構図・相方を保持。一時既定は顔と眼が−Y、横移動は未校正。異なる学習や個別割当もそのまま尊重し、比較基準は本人の保存済み2Dとする。
- **3DはON時に4成分を反転**、OFF時は現行方向。[観測と校正](../../../../../experiments/player-stage-phase3/motion/contract.md)を原軸で送り、方向は入力直下の別項目とする。`Input/StageInputInbox.cs`、`StageInputFrame.cs` を経て `BodyDriver.cs` の最短角差Y・Zと位置差X、`FaceDriver.cs` の両眼平均差Yを補正。体・肩・腕、髪・タイを後続で駆動。画像・カメラ・テクスチャ・表情の左右は保つ。切替時は旧入力・遅延更新・追従履歴の混入を防ぎ再送。校正の保存値は変更しない。

## Wave 1の比較条件

CがUnityとGPUを専有し、`apps/player-3d/build.ps1` の `-Replay` と `-Isolated` を直列再構築。前者は通信を通らないので再生入口にも方向を渡し、後者で実通信の切替を確認する。旧子は未知の項目を黙殺し得るためEと親子の版・成果物ハッシュを照合し、配布版も再構築する。

[既存録測](../player-stage-phase3/w2-d.md)の7区間5,699件で観測・校正の不変を確認する。区間1を正面、2の204・339番を傾きと肩、7の272・998番を視線、6を表情に使用。3は追跡無効548件での中立復帰、4・7は[追跡再開](../player-stage-phase3/w2-e.md)を検証する。合成の左右単軸、非ゼロ正面・±180°、個別反転併用・欠測・切替・再起動を加える。同じ入力から得た2Dと3Dの顔・瞳・頭頂・肩・位置の向きを両設定で照合し、衣装と帽子の印の左右を保持。W0では実装・ビルド・描画試験未実施。
