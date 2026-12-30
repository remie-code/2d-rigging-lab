# W0 B　登録モデルの手と袖を調べる

[製品判断](../../discussion/runtime-player/architecture/hand-tracking-product.md)と[統合計画](../../discussion/runtime-player/implementation/orchestration/hand-tracking-product-plan.md)に対応する検査。2衣装の固定名とハッシュはこの試験専用。製品コード、登録、配布物を変更しない。

## RTMW の手振り、手返し、指の合成試験

[手首と指の製品化計画](../../discussion/runtime-player/implementation/orchestration/rtmw-hand-motion-plan.md) の Wave 1 用。Windows の PowerShell 7、Unity 2022.3.22f1、Node.js 24 で、専用 worktree のルートから実行する。私有モデル・録画・カメラは使わない。

```powershell
.\experiments\player-stage-phase3\motion\integration\test.ps1
.\experiments\hand-tracking-rig\test-contract.ps1 -Temporary
.\experiments\hand-tracking-rig\test-hand-motion.ps1
```

- 1 本目は顔と身体、2 本目は製品・再生用コンパイル、形式、観測とホスト、TCP ループバックの回帰試験。`-Temporary` を付けると OS の一時領域に新設した `contract-<GUID>` に出力する。
- 3 本目は OS の一時領域に `hand-<GUID>` を作り、Unity を非表示の `-batchmode -nographics` で実行する。実際の Transform で組み立てた合成リグに対し、既存 HandTests の通常・指なし、顔の初回校正・停止後の姿勢復帰なども実行する。結果は表示されたディレクトリの `done` と `test.log` で確認する。隣に `hand-tracking` worktree（4f3990d4）があれば合成36観測の `targets.json` を liveInput と照合し、`comparison.txt` を残す。参照元がなければ比較を省いた旨を警告する。
- 手首は側面を通る回転、手前の向き、ピースでの誤回転、左右反転を検査する。指は手振りの振り返しに2観測続けて誤握りを入れ、4指の第2関節の曲げが8度未満、その後に静止して握ると人差し指が80度を超えることを確認する。基準画素は1280×720で、横・縦それぞれの比で換算する。同時刻の新規観測は速度判定の根拠にしない。
- 観測の重複、保持、部分欠測、腕と手形の失効、再取得、停止・世代と解像度変更を検査する。30 Hz の同じ観測を 30 Hz、60 Hz、不均等な刻みで描画し、各観測区間末の角度差を手首3度未満・人差し指第2関節6度未満とする。実衣装での見え方と負荷は Wave 2 の確認対象。
- 挙手したまま手だけを約200 ms保持または部分欠測させ、約233 msで再取得する。30 Hzと60 Hzの描画で、同じ握りなら最初の描画での手首と人差し指第2関節の変化は各0.1度未満、開きながら手首を返す場合は各630度/秒と650度/秒の追従上限内に収まることを検査する。

## 再現

Windows の本人アカウントで PowerShell 7、Unity 2022.3.22f1、Node.js 24 を使用する。Unity と負荷計測の空きを確認し、製品 worktree のルートから実行する。

```powershell
.\experiments\hand-tracking-rig\probe.ps1
# 既存の結果だけを検査する場合は表示されたプロジェクトを指定
node experiments/hand-tracking-rig/verify.mjs 'C:\workspace\remie\private\hand-tracking\product\B\<GUID>'
```

- 起動スクリプトは保存先の再解析ポイントを拒否し、専用 B の ACL を本人・管理者・SYSTEM に限定する。空でない継承ディレクトリでは中止する。毎回新しい GUID の Unity プロジェクトを作り、非表示の `-batchmode -nographics` で実行する。probe.log、normal.json、furisode.json はその直下に限定する。カメラ、UDP、実験映像は不要。
- Player の character-registry.json の models に配布ディレクトリと packageId が一致する各1件を確認する。通常版の内部 ID は旧版名。各マニフェストの表示名・Unity版・bundle名・asset名、bundle実体の SHA-256 とマニフェストおよび固定値の一致を検査する。実験版 4f3990d4 の avatar/AvatarProbe.cs と probe.ps1 を基に両衣装、掌基準軸、袖と制御の検査を追加した。
- 有効なメッシュの直接ウェイトを GetAllBoneWeights で集計する。初期回転から骨ごとにローカル XYZ、腕と指では下記の曲げ軸でも −45°、−15°、15°、45°、0° に設定する。BakeMesh の変位をワールド換算し、直接ウェイトのある頂点のうち1個以上が 0.1 mm を超えて動き、復帰時の最大誤差が 0.01 mm 以下であることを要求する。子孫の追従や混合ウェイトの影響を含む。軸応答を試す角度であり、可動限界や自然さの評価は含まない。

## 実物から分かったこと

両衣装とも Chest から Shoulder → UpperArm → LowerArm → Hand と続き、手首直下に Thumb・Index・Middle・Ring・Little の各3節がある。両手の全指に R30_Portrait の直接ウェイトがあり、個別の回転と復帰が可能。腕のメッシュ分担は衣装で異なる。振袖の UpperArm.R は Cloth だけに直接作用するため、肌の直接ウェイトを一律には要求しない。

掌の前方を手首から中指付け根、横を小指から人差し指の付け根へ取り、前方と横の外積で法線を作る。曲げ軸は横を左で正、右で負に取る。各骨の静止時ローカル空間へ戻した両軸について、単位長と直交、手首と指での衣装間の方向一致（内積 > 0.9999）を検査する。肩の姿勢には衣装差がある。親指と他指でローカル軸が異なるため、固定の XYZ 角を全指に適用しない。W1 では左右・指・節ごとの任意のパスを Exporter から渡し、実モデルの静止姿勢から基準を作る。指の定義がない旧形式では腕と手首までを維持する。

振袖は LowerArm の下で手と並ぶ SodeL / SodeR の各 1 → 6 → End。各6節に Cloth の直接ウェイトと変形があり、End に直接ウェイトはない。配布先と同じ output 下の `experiments/remie-v18-furisode/PlayerExport/Assets/FurisodeLite03/FurisodeCollar.prefab` の袖根に引き戻し、ばね、重力、衝突等の設定がある。`Editor/FuriExport.cs` の Source は MonoBehaviour を除去し、[StageExporter](../../packages/stage3d-exporter/Editor/StageExporter.cs) は Animator を停止して controller を外す。実物にも Transform、停止した Animator、SkinnedMeshRenderer だけが残り、マニフェストに袖のバインドはない。前腕追従は残るが、挙手したときに袖を重力で垂らす制御は移っていない。W4 で通常衣装と分けて袖の垂れ、手振り時の遅れ、復帰、貫通を見て、必要なら袖根からの補正を試す。大規模な物理追加は別判断。

## 身体側への移植単位

比較基準は `experiment/player-hand-tracking` の `4f3990d4:experiments/player-hand-tracking/`。live/runtime.py の LIVE_CONFIG と tracking/stable.py の stabilize_rtmw を使う。実機版の hybrid キーは RTMW 単独出力の受け渡しに残った名前。以下のファイルは avatar/ 配下。

1. **観測から骨格目標まで**　live.mjs の liveInput、arm-hold.mjs の causalRig、arm-ik.mjs の rigFromProbe / solveFrame / solveArm、render-input.mjs の retarget を Stage3D へ移す。左右の肩・肘・手首と手21点を元画像座標、時刻、連番、信頼度、欠測・保持とともに受ける。反転設定は一度だけ適用。画像の右・下を Unity の −X・−Y に変換し、肩幅の因果的な平滑値で m に換算する。上腕根と前腕根と手首から長さを求め、肩相対の目標、肘方向、挙手に伴う高さ・仮の奥行き補正、到達範囲内の二骨 IK を再現する。手は手首相対。未来の肩幅を使う solveClip や実験時の固定骨格は使わない。
2. **観測時刻での保持**　左右独立の ArmHold.step で手首の静止点と肘方向を保ち、必要時に再度 IK を解く。肘から見た手首の高さで開始は +12 mm 超、維持は −12 mm 超。腕欠測 120 ms、手形 220 ms、挙手維持 320 ms を区別する。上流の held は手の鮮度を更新せず、挙手を開始せず、掌反転を確定しない。横向きの掌は符号付き面積と連続2観測で反転を判断。新しい連番だけで進め、世代・衣装・反転変更で旧履歴を混ぜない。
3. **描画時刻での適用**　LiveViewer.LateUpdate と RenderArms.Driver の stable / raised 経路を使う。既存 StageMotion の顔と身体の基準姿勢を毎回作り、その上に胸の傾き、鎖骨、上腕、前腕、手首、指の順で加える。顔の未校正時にも手を更新できるよう StageMotion.Tick の早期 return と分離する。実験順序は motion.Tick 後に上書き。指と手首の静止回転を毎回復元し、腕と掌の出入りの時間、各部の速度制限、手首 68° 制限、指の開きと曲げを維持する。入力自体の停止は LiveViewer の到着後 120 ms を基準に解除し、描画による鮮度の延長を防ぐ。顔入力、通常姿勢、髪やネクタイの更新を止めない。

## W2 比較条件

正面上部の同一映像、同一の顔系列・初回校正・モデル・反転設定で、RTMW GPU 単独上限 30 fps、挙手時のみ、描画 60 fps 目標。実験 LiveViewer のカメラ位置 (0, 1.34, 2) m、Y 回転 180°、垂直画角 24°、960 × 540 に合わせる。通常衣装を先に比較する。実験 UI や録画は移植しない。

- 同じ観測列と時刻で両実装の左右別の有効・保持・挙手・掌符号、手首と肘の位置差、指の向きと角度、欠測後の解除時刻を比較する。連番逆転、入力停止、片手だけの欠落、反転、顔だけの途絶を含める。保持中の再検出扱い、肘や掌の突然の反転、解除後の残留を調べる。
- 次に推定から描画までを同じ入力時刻と描画刻みで同期し、左右、ピース保持、頬、画角復帰、手振り、脱力を並べる。目標座標と描画後の姿勢を区別し、本人の目視判定を待つ。実測と比較画像はすべて外部の制限領域に置く。

## W1　形式と観測契約

W0 と同じ専用領域を使う。登録の変更は不要。Unity の検査は計測と重ならない時間帯に行う。

```powershell
.\experiments\hand-tracking-rig\probe.ps1 -Bind
.\experiments\hand-tracking-rig\test-contract.ps1
```

- `-Bind` は新規 Unity プロジェクトに現行 Stage3D 形式のソースと StageFingerPaths、振袖制作環境に保管済みの Newtonsoft.Json 3.2.1 パッケージを複製する。両衣装の登録・SHA-256 を確認し、表示されたプロジェクトの `legacy/{remie,remie-furisode}` にある検証複製で StageFormat.Bind を実行する。W0 で確認したモデル固有の対応表から Exporter のヘルパーで指パスを生成し、`fingers/{remie,remie-furisode}` に同一 bundle と新マニフェストを配置する。新マニフェストを読み戻し、同じインスタンスで全指の参照を照合する。証拠は probe.log と bind.txt。これはモデル読込の検査で、独自シェーダーの描画や AssetBundle 再ビルドは含まない。
- `test-contract.ps1` は Unity Editor 付属の Mono を使い、実 API に対するコンパイルと、合成シーンによる既存の形式試験・指の欠損や重複・間違った親・スキン参照・Exporter の試験を実行する。出力は B 直下の新規 contract-<GUID> に限定し、結果は result.txt に残す。
- [観測 v1](../../discussion/runtime-player/architecture/hand-observation-v1.md) の共通 fixture を C# で独立に読む。StageHandObservation.Decode は観測単体、StageHandInbox.Accept は C が再シリアライズした外枠除去後の payload 用。受信側単調時計の ms で Read し、送信時の ageUs に受信後の経過を足す。120 ms ちょうどを含む鮮度、新規性、逆順、旧世代・停止、部分欠測、保持を検査する。C→B の通信遅延補正、セッションと ACK は W3。姿勢への適用と反転は W2。

## W2　挙手・保持・IK と描画

`-Model` には W1 の `probe.ps1 -Bind` が作ったディレクトリ名、`-Run` には [D の比較用入力](../hand-tracking-parity/README.md) の作成済みディレクトリ名を使う。両方とも小文字16進32桁。実験 worktree は 4f3990d4 のまま隣に置く。検証環境だけがこの配置に依存する。GPU を使う8区間描画は別の Unity や推論計測と時間を分ける。

```powershell
# 既存の顔と身体の回帰試験、製品用・再生用コンパイル
.\experiments\player-stage-phase3\motion\integration\test.ps1
.\experiments\hand-tracking-rig\test-contract.ps1
# 非GPUの合成検証
.\experiments\hand-tracking-rig\replay.ps1 -Model <モデルID>
# 同じ合成検証と通常衣装の8区間の描画
.\experiments\hand-tracking-rig\replay.ps1 -Model <モデルID> -Run <比較ID>
```

- 合成検証は通常衣装の旧形式と指付き形式を同一の実物にバインドする。顔が未着の挙手、反転、保持だけの手、手首角、指なし、失効と復帰、挙手中の初回顔校正、手の停止後の顔・身体、反転世代の切替を検査する。Unity の結果は B 配下の新しいプロジェクトの `done` と `replay.log` に残る。付属の `node experiments/hand-tracking-rig/compare-targets.mjs <プロジェクト絶対パス>` は同じ場所の targets.json と実験 liveInput を使い、合成36観測の挙手・手形の有無・掌符号と肘および手首の目標位置（誤差 0.2 mm 未満）を比較する。
- 製品側は `StageMotion.Tick(face, hands, dt)` に StageHandInbox.Read の戻り値を渡す。描画間に複数の新着を順に処理するときだけメインスレッドで `ObserveHands` を先に呼ぶ。同じ世代・連番を二重適用しない。手を加えた分の回転を次の顔校正・通常姿勢の計算前に戻し、既存の身体や二次動作を更新してから手を重ねる。指なしでは前腕方向を手首の基準とし、指の名前検索や推測をしない。実 IPC への配線は W3。
- `-Run` を付けると D の各区間の right.jsonl を B に複製し、手の観測を撮影時刻順に処理して同時刻以下の最新の顔を反映し、60 Hz で描画する。入力は再生専用の ageUs=0、非反転。遮蔽等の欠測はそのまま扱う。実験側と同じ空シーン、カメラ、光源、毎回の BakeMesh を使い、各区間の `right/00000000.png` から連番で出力する。実写は表示しない。オフラインの画像生成速度は実機の表示 FPS ではない。
- Editor の最初の描画だけが単色になる場合があるため、先頭の姿勢のまま BakeMesh、Render、ReadPixels を一度行ってから同じ処理で1枚目を出力する。Tick は1回だけ。既存の比較試行の先頭を検証し直すときは `-Run` に `-FirstPair` を追加する。新しい専用プロジェクトに talk の先頭2枚だけを生成する。2枚目の SHA-256 が既存と一致した場合のみ、別の比較用複製の1枚目に再描画した画像を使う。

## W3　実通信と本人確認用ビルド

PowerShell 7 で `SPOUT2_ROOT` に既存の Spout2 SDK 2.007.017 のディレクトリを指定する。各ビルドは B 直下の新しい作業用複製で行う。製品に実験スクリプトや録画素材は不要。

```powershell
.\experiments\hand-tracking-rig\test-contract.ps1
.\experiments\hand-tracking-rig\build-stage.ps1
.\experiments\hand-tracking-rig\test-stage.ps1 -Build <通常ビルドのディレクトリ名> -Model <W1の検証複製のディレクトリ名>
.\experiments\hand-tracking-rig\build-stage.ps1 -Isolated
```

- `test-contract.ps1` では既存の StageHost と StageTransport の試験も実行する。TCP 上で顔と手を交互に送り、ACK の独立、分割送信の滞留、停止中の入力、旧世代の停止、再開後の保持点、反転、モデル切替時の新規セッション、不正な手の入力後にも顔が動作することを検査する。
- 通常版は `apps/player-3d/local/build/`、隔離名簿版は別ディレクトリの `apps/player-3d/local/build-isolated/`。実通信の試験は通常版 Stage3D を非表示で起動し、モデル複製と共有合成データで接続、QPC 時刻の手入力、ACK、手の停止、描画応答と終了を確認する。カメラ・UDP・Spout 出力を使わない。結果は B の新規 smoke-<GUID>/result.txt に残す。送信検証には隔離名簿版を使用する。

## W4　振袖の比較

`probe.ps1 -Bind` は振袖の検証複製にのみ、実物の左右の袖根と末端を指定する。旧版の振袖を比較するには W1 の指だけを追加した複製を使用する。どちらも同じ AssetBundle を使用し、既存の登録には触れない。

```powershell
.\experiments\hand-tracking-rig\replay.ps1 -Model <W1の検証複製> -Run <BのW2通常衣装の全区間試行> -Furisode
.\experiments\hand-tracking-rig\replay.ps1 -Model <W4の検証複製> -Run <同じ通常衣装の全区間試行> -Furisode
node experiments/hand-tracking-rig/compare-sleeves.mjs <袖指定なしの試行の絶対パス> <袖指定ありの試行の絶対パス>
```

全フレームで両袖の下がり量、鉛直下との角度、手首と肘の高さを `sleeve.csv` に記録し、10コマごとと最終コマに通常衣装と同じ構図で PNG を出力する。両試行の入力一致、腕の高さ、手首が肘より高い間の袖の上下、開始・挙手後の復帰画像を検査する。合成試験では15度を超える初期傾きで片腕だけを挙げ、反対側の袖と停止後の復帰も検査する。袖口や胴体との交差、指の見え方は通常衣装と同時刻の画像で目視する。静的な袖根補正のため、袖口に折れが残ることがある。
