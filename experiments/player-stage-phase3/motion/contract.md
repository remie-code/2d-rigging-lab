# 3Dの身体表現に渡すもの

[Phase 3 の合意](../../../discussion/runtime-player/architecture/stage-phase3-decisions.md)と[振り子版](../../../discussion/runtime-player/implementation/reviews/player-3d-feasibility/w4-hair-pendulum.md)に沿った Wave 0 の引継ぎ。以下は B・C・D・E の後続実装向けで、Wave 0 の静止画試験に全項目が実装済みという意味ではない。実測と模擬の比較は [README](README.md) を参照。

## B で設定し C で解決するもの

制作プロジェクトで [ApplyReferencePose](../../player-3d-runtime/Assets/Editor/BuildWave1.cs) と同じ脱力姿勢を焼き込む。Idle 適用後、世界 +Z 軸回りに上腕、前腕、手を左で +4.25°、+0.7°、−13°、右で逆符号に調整した姿勢が起点。二重適用しない。単位は m、正面は +Z、上は +Y、L の上腕は −X 側。カメラの移動・配信倍率・解像度変更を骨や重力へ伝えない。

モデル情報の `bones[{role,path}]` と `renderers[{role,path}]` はルート相対の Transform パスを使い、階層を `/` で区切る。`shapes[{role,renderer,name}]` は renderer の役割と実メッシュの形状名を結ぶ。次の役割は採用モデル向け。共通ランタイムは制作者の実パスや素材名を決め打ちしない。

| 対象 | 採用モデルの役割 | 読み書き |
|---|---|---|
| [身体](../../player-3d-runtime/Assets/Body/BodyDriver.cs) | Hips、Spine、Chest、Neck、Head、左右の UpperLeg、Shoulder、UpperArm、LowerArm、Hand（末尾 .L と .R） | Hips の位置と各骨の基準姿勢からの世界回転差。脚の世界回転を保つ。手は前腕に追従し手首位置の比較に読む |
| [顔](../../player-3d-runtime/Assets/Face/FaceDriver.cs) | Portrait（R30_Portrait）の Blink、EyeSmile、Mouth_A、Mouth_I、Mouth_U、Mouth_E、Mouth_O と同じ親を持つ Eye.L、Eye.R | 両目のローカル回転と7形状のみ。閉眼と笑みは合計 1 を上限に配分し、形状は 0〜1 から Unity の 0〜100 へ変換。CSV は各列を丸めるため合計 1.000001 の例もある |
| [髪](../../player-3d-runtime/Assets/Hair/HairDriver.cs) | Fall0〜4 各6節、LockL/R 各4節、FlickL/R 各3節、Bangs0〜2 各2節。各列の末尾は `_1` からの連番と `_End` | 12列50骨を回転。12個の End は長さを求めるために読む。Head、Chest と帽子を上書きしない |
| [ネクタイ](../../player-3d-runtime/Assets/Tie/TieDriver.cs) | TieRoot、TieChest、Tie01〜04、Garment（R30_Garment） | 結び目は胸に追従。TieChest は接触中心、回すのは Tie01〜04 のみ。衣装メッシュの投影検査は試験専用 |

書き出し時と読込時に必要な役割の欠落、重複、参照先の取り違え、親の不一致、ゼロ長の節、非有限値、未対応の版を検出する。失敗時は役割と理由を返し、そのモデルを再生可能と通知しない。別の骨への自動置換や前モデルの参照の流用はしない。

## D の共通処理と制作側の調整値

C がモデルと解決済みの参照を D に渡す。D は脱力時の位置、回転、各節の長さと方向を一度だけ取り、同一の経過秒で身体、顔、髪、ネクタイの順に進める。[記録再生](../../player-3d-runtime/Assets/MotionReplay.cs)と[ライブ](../../player-3d-runtime/Assets/LiveStage.cs)でこの順は共通。頭と胸の回転差を髪、胸の回転差をタイへ渡す。モデル交換・再校正時は元の姿勢から初期化し、前の速度を持ち越さない。役割の解決、時系列のフィルター、姿勢の合成、振り子の積分、骨長を保つ接触補正は共通処理。

Wave 2 用のモデル設定は B で制作し、C の形式に `motion.version = 1` として追加する想定。以下が本人モデルで再現する値と、残る係数の参照元。プロファイルの具体的なフィールド名と検証は後続の実装で確定する。

- [身体](../../player-3d-runtime/Assets/Body/BodyMotion.cs)の姿勢制限、肩・肘・前傾への配分、腰の反りと顎の補正、呼吸の周期 4.6 秒、胸 ±0.27°、鎖骨 ±1°。頭と位置から推定した肩・腕や呼吸に独立した計測値はない。
- [表情](../../player-3d-runtime/Assets/Face/FaceResponse.cs)の視線制限（横 ±9°、縦 ±6°）、瞬きと笑みの応答、口角専用形状がない場合の口形の配分。母音推定で使う本人の参照値とライブの正面校正は別に扱う。生の録測ファイルをモデルに含めない。
- [髪](../../player-3d-runtime/Assets/Hair/HairMotion.cs)は `original=false, pendulum=true`。Bangs は従来の追従。他の房では列長の 66% と 22% の振り子を使う。長い側の減衰比は Flick が 0.43、ほかは 0.32、短い側は 0.51。変位制限は Fall、Lock、Flick 順に 0.15、0.085、0.045 m。頭への追従割合と胸基準の背面・前面・肩外側の近似面は Step と Constrain を参照。重力 9.81 m/s²、積分の刻みは最大 1/180 秒。
- [タイ](../../player-3d-runtime/Assets/Tie/TieMotion.cs)は骨の長手方向をローカル +Y、基準姿勢で Tie04 からの仮想終端の世界差を (0, −0.066, 0.004) m とする。応答用の長さは順に 0.08、0.13、0.18、0.23 m。上2節の接触半径は 0.151、0.154 m、下2節の腰の前面は Tie01 基準の +Z に 0.046、0.036 m。横振れは上 ±10°、下 ±16°。実際の骨長は維持する。

## E から D へ

Player が外部入力と校正を所有する。E が受けた校正と顔・身体の観測は別々に読める状態を保つ。D で 2D 用の補正済みパラメータを再利用したり、受信ポートを開いたりしない。

- `sampleSeq`、親の単調時計上の `observedMs`、送信時の経過 `ageMs`、`tracked`。時刻差を秒に換算し、時計の起点が異なる親子の値を直接引かない。古い観測や重複の処理は E が担う。
- 観測と `calibration` の両方に `headDeg`、`positionM`、`leftEyeDeg`、`rightEyeDeg` の xyz。角度は度、位置は m、軸順と符号は記録のまま。校正には `revision` と `valid` を持たせる。D は校正済みの頭の各軸に最短角差、位置に差分、視線に左右平均の差を一度だけ適用する。未校正と基準変更は E の状態を用い、記録の中立値をライブへ流用しない。
- `weights` は名前と 0〜1 の値の組。必要な14個は `jawOpen`、`mouthFunnel`、`mouthPucker`、`mouthClose` と `eyeBlink`、`mouthSmile`、`mouthStretch`、`mouthLowerDown`、`mouthUpperUp` の各 `_L`、`_R`。無効な観測の古い値を演技に使わない。
- 追跡無効の受信と無通信は E が別々に通知する。D は欠測の経過秒を重複させず、顔は 80 ms 保持後に時定数 140 ms、身体は 250 ms 保持後に時定数 400 ms で中立へ戻す。長い欠測からの復帰直後は顔 120 ms、身体 180 ms の追従を緩める。無通信の発生と再開、再校正時の飛び、静止後の揺れは Wave 2 で別々に試す。録測で保証できるのは追跡無効を含む記録時刻列への応答まで。
