# 旧Avatar Playerで、登録から配信までを誰が担っていたか

2026-12-18、シルフ調査。[2D・3D切り替えの概念整理](../architecture/character-2d-3d-concept.md) に対する実装の棚卸し。ソースの静的追跡と過去記録の照合に限る。今回はビルド、カメラ・トラッカーの起動、OBS接続、Remie v1.7の登録を行っていない。

**通常のPlayerにも、頭の入力だけから胴・肩・腕の姿勢を作る経路がある。** 一方、指カメラは通常画面でPICOと組み合わせる。配信用の揺れは、登録時にPhysBoneの設定を取り出し、実行時に独自計算する。これらのコードがあることと、Remie v1.7で望む動きが得られることは別々に検証する必要がある。

## 読んだ版と記号

- 主対象は [avator-player](C:/workspace/remie/code/avator-player) の `codex/remove-rig-scale-veto`、HEAD `662f2ba` と作業ツリー。未コミットの `BodyRigBinding.cs` は各Transformの負・非一様スケールを一律拒否する検査を外している。ほかに `BodyMotionReplayEvidence.cs` と `Test-BodyMotionRig.ps1` に差分あり。この状態をビルド済み製品と同一視しない。
- [v1.5登録用の別作業ツリー](C:/workspace/remie/code/avator-player-remie15) は `claude/remie-v15-blink-profile`、`b35e7fc`。両HEAD間の差分は登録用 `ModelRegistrationPreparation.cs` だけ。上の未コミット変更は含まない。
- 以下のパスの起点は [D＝WinUIのDesktop](C:/workspace/remie/code/avator-player/apps/desktop/src/AvatarPlayer.Desktop)、[U＝Unity Renderer](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer)、[E＝登録用Unity Editor処理](C:/workspace/remie/code/avator-player/scripts/model-registration/unity)。ソース位置は調査時点。

## 1. 使う人から見た操作と責務の所在

| 操作 | 主担当と受け渡し | コードの入口 |
|---|---|---|
| Unityプロジェクトを選び、保存済みシーン、ルート、プロファイルを選ぶ | Desktopが静的に候補を列挙。登録確定時にPowerShellを介し作業用コピーでUnityを実行する。候補に出た時点ではHumanoid等は未検証 | D `ModelManagement/PowerShellModelPreparationClient.cs` の `DiscoverAsync` と `PrepareAsync`、同 `StaticModelRootDiscovery.cs`、`scripts/model-registration/Invoke-ModelRegistrationPreparation.ps1` |
| 登録・選択・削除・前回表示の復元 | Desktopが成果物を検査し、登録ID単位で台帳、調整値、選択プロファイル、Stage Motionを管理。最後の表示IDから有効な登録を復元する。表示位置・照明も登録単位。別の姿を同一人物として束ねる層はこの登録単位に見当たらない | D `ModelManagement/DesktopModelRegistration.cs` の `ModelRegistryEntry`、`ModelRegistrationWorkflow.PrepareAndCommitAsync`、`ModelRegistrationContracts.cs` の `ModelIdentity`、`Shell/DesktopModelLifecycle.cs` |
| 起動・モデル切り替え | Desktopが非表示のUnityプロセスを起動し、起動世代ごとの名前付きパイプでモデル選択・追跡・設定を制御。Rendererが初期引数または選択要求から成果物を読み、モデルと表情・物理の参照を張り直す | D `Shell/MainWindow.xaml.cs`、`Renderer/AvatarPlayerRendererSupervisorFactory.cs`、U `Runtime/AvatarPlayerRendererRuntimeBootstrap.cs`、`ModelLoading/SharedModelPayloadRuntime.cs`、`Tracking/TrackingSessionPipeServer.cs` |
| 追跡を開始・停止し、左右反転や入力を選ぶ | 通常起動はDesktopが接続とモデルの状態を見て入力設定の反映を確認し、開始を指示。PICOの準備、カメラ選択、入力の好みと反転設定の保存もDesktop。Rendererが受信・身体の初期化と停止を実行 | D `Shell/PlayerTrackingCoordinator.cs`、`Persistence/PlayerTrackingPreferencePersistence.cs`、`MirrorModePreferencePersistence.cs`、U `Tracking/AvatarPlayerTrackingSessionOwner.cs` |
| 表情を選択・解除する | Desktopが表情候補と選択状態を扱い、Rendererが対象を解決して顔追跡との競合を制御。表情固定中にも顔以外を更新する経路がある | D `Shell/FacialChangeProductSession.cs`、U `Tracking/FacialChangeExpressionCore.cs`、`AvatarPlayerLiveTrackingRuntime.cs` の `ApplyOnMainThread`、`RecoverUnlockedFace` |
| 位置・倍率・明るさを調整し、映像を確認する | Desktopのプレビュー上でドラッグとホイール操作。描画・照明と送信はUnity、Desktop側は受信して表示する | D `Shell/MainWindow.xaml`、U `Runtime/DisplayTransformRuntime.cs`、`Output/AvatarPlayerStageLightingRuntime.cs` |
| 終了する | Desktopが追跡・通信・Rendererを順次解放。管理対象の子プロセスには通常の終了を先に要求し、タイムアウト時の強制終了経路も持つ | D `Shell/MainWindow.xaml.cs` の `ShutdownAsync`、`Renderer/RendererProcessSupervisor.cs` の `CloseAsync` |

## 2. 登録時に何を作っていたか

[登録処理](C:/workspace/remie/code/avator-player/scripts/model-registration/unity/ModelRegistrationPreparation.cs) の390–545行付近で、選択したルートのHumanoidと表情設定を調べ、ベイク後にも骨格、Descriptor、表情の対応、マテリアルを検査する。非対応シェーダーはエラーにする。表情カタログ、ハンドサイン、指形、揺れ設定を抽出し、実行用ルートから全MonoBehaviourを除去。Prefabと必要な独自シェーダーをAssetBundle化し、マニフェストと補助ファイルをまとめる。U `ModelLoading/SharedModelPayloadRuntime.cs` がBundleを読み、実体と名前・インデックス等の整合を検査する。

**制作側への依存が表れた箇所**は片目閉じ。Remie用の解決はAvatar Optimizer 1.9.18を条件とし、`TryResolveRemieBindings` が特定メッシュの `Wink.L/R` を探す。主対象では `BodyHead_Joined`、[v1.5対応版](C:/workspace/remie/code/avator-player-remie15/scripts/model-registration/unity/ModelRegistrationPreparation.cs) で `Remie_BodyFace` が加わった。Rendererも既知の専用プロファイルIDを検査する。v1.7の顔は [送信時の記録](C:/workspace/remie/codex/astra-3d-modeling/output/releases/remie-v17/knot/publish-build.json) で `R30_Portrait`。その名前のままなら二つの照合名とは一致しない。通常の両目閉じ、モデル全体の登録可否、専用の片目閉じの成立はそれぞれ別の問い。

## 3. 頭だけで身体はどこまで動くか

### 通常画面からの到達条件

1. 登録モデルを開き追跡を開始する。PICOと指カメラは初期値OFF。U `Tracking/AvatarPlayerTrackingSessionOwner.cs` の `EnsurePlayerBody` は通常起動でも呼ばれる。開始時には骨格のバインド、前のポーリングの停止、揺れ処理の準備完了を待つ。
2. U [AvatarPlayerLiveTrackingRuntime.cs](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/Tracking/AvatarPlayerLiveTrackingRuntime.cs) がiFacialMocapのUDP 49983を受信。受信データは顔と表示用の処理に加え、`BodyHeadReceiverBridge` にも渡す。Desktopの操作用パイプとUDPの所有者は異なる。
3. 頭の有効な位置と回転が届いた状態で「正面を合わせる」。未校正なら `awaiting-head` で脱力姿勢を表示。U `BodyMotion/Calibration/BodyInputSession.cs` の `TryAlignHead`、`TryInitializeHead`、`TransformHead` が頭の基準を扱う。PICOなしで頭の基準があれば `head-only` で姿勢を反映できる。手の校正を完了扱いにはしない。

### 片方の肩だけが止まるかを見る際の注意

[BodyMotionRuntimeOwner.LateUpdate](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/BodyMotion/Runtime/BodyMotionRuntimeOwner.cs) → `BodyMotion/Runtime/BodyHandCalibrationFlow.cs` の `Step` → [CoordinatedBodySolver](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/BodyMotion/Solver/CoordinatedBodySolver.cs) の `Solve / Filter / Arm` → `BodyPoseCommitter.TryCommitHeadOnly` の順に追う。

- **胴と首**　頭の左右・前後の変位で胴を傾け、頭の回転差も既定で18%取り込む。背骨・胸・上胸には身体基準で同じ回転差を与え、首は胴から頭側へ45%補間。頭には観測を反映した目標回転を与える。各関節に18%ずつ加算する処理とは異なる。
- **両腕**　頭だけのときは両手を欠測として同じソルバーへ渡す。欠測が続くと基準手首に戻る。[BodyRigBinding.Capture](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/BodyMotion/Rig/BodyRigBinding.cs) は初期上腕付け根から腕長の外13%、下93%、前6%に基準を置く。胴が傾いて肩が移動すると、この手首目標に向かって両腕の肘・手首が解かれる。
- **肩**　肩ボーンがあれば親の回転差に、手首の相対高さに応じた上下と、前への距離に応じた回転を加える。手首が肩より腕長の55%以上低いと持ち上げ率は0で、既定の下げ角12度に留まる。低い基準手首の近くでは、両肩が胴について動いても左右独自の挙上は出にくい。これは式からの読みであり、見た目の自然さは未評価。
- **別経路との区別**　旧 `ApplyBodyFollow` や `ApplyHead`、`ApplyPoseArmFollow` は `BodyMotionOwnership.BlocksLegacy` で所有済みの骨への書き込みを避ける。通常版の肩や前傾を旧式の背骨2度・胸3度という定数だけで説明できない。

### 顔、画面の動き、手の入力

- 顔用の正規化はU `Tracking/CommonTrackingNormalizationDefaults.cs` と `AvatarPlayerLiveTrackingRuntime.Project`。チャンネルごとの基準・範囲・ゲインとモデル別調整を使う。共通の瞬きは左右の大きい方、専用側は左右別。母音5種の合成と視線もここで処理する。左右のSmile値を読むコードだけでは、v1.7の `EyeSmile` に結びつく証拠にならない。
- 頭のX/Z差分にはもう一本、`StageMotionInput.Publish` → U `Runtime/StageMotionProjectionRuntime.cs` → カメラ投影の横移動・拡縮という経路がある。身体の前傾とは別に効く。骨格の確認時はStage Motionの有効状態も記録する必要がある。
- PICOを使う通常画面には手の見本、取得、確認、再試行がある。指カメラはD `Shell/MainWindow.xaml` とU `BodyMotionRuntimeOwner.ConfigurePlayerInput` の両方でPICO併用が条件。指の形と手首の位置は別入力。旧カメラ用コードや `-bodyMotionPrototype` の存在から、通常画面でカメラ単体の全身追跡が使えるとは判断できない。

## 4. 揺れと出力

**髪・衣装**　E `PortableSecondaryMotionProfileExport.cs` と `PortableSecondaryMotionProfileCompiler.cs` がPhysBone、コライダー、参照関係などを `secondary-motion.json` にまとめる。実行時は上記身体処理の順序31000に続き、U [AvatarPlayerSecondaryMotionRuntime.cs](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/SecondaryMotion/AvatarPlayerSecondaryMotionRuntime.cs) が順序32000の `LateUpdate` で独自XPBD計算を実行し、接触・角度制限等を扱って姿勢を確定する。VRChatでの揺れと同じ結果になる保証はない。特にv1.7ではネクタイ上部と胸、下部と膝の接触、髪の静止時の輪郭をまだ比較していない。

**OBSとプレビュー**　[Unityシーン](C:/workspace/remie/code/avator-player/apps/renderer/Assets/Scenes/AvatarPlayerRenderer.unity) は背景αが0。[出力処理](C:/workspace/remie/code/avator-player/apps/renderer/Assets/AvatarPlayer/Output/AvatarPlayerStageLightingRuntime.cs) は1600×1280のARGB32テクスチャをKlak.Spoutの `keepAlpha=true` で送る。送信元は1個を想定し、固定名 `AvatarPlayer.Renderer.v1` を検査する。D `Preview/NativePreviewBridge.cs` の先の [C++受信側](C:/workspace/remie/code/avator-player/apps/desktop/src/AvatarPlayer.Preview.Spout/AvatarPlayerPreviewSpout.cpp) も同じ固定名を使う。表示用SwapChainは `DXGI_ALPHA_MODE_IGNORE`。Desktopで見えたことだけでOBSの透過を判定できない。二人を同時に別送信元へ割り当てる処理もこの経路では確認できない。

## 5. 実際の確認範囲

| 記録 | 言えること | 残る問い |
|---|---|---|
| [2026-08-12の旧T2レビュー](C:/workspace/remie/code/avator-player/discussion/product-reframing/implementation/reviews/tracking/t2-body-follow/t2-live-head-position-body-follow.md) | 実入力で前後左右、顔との同時動作、基準復帰を本人確認 | 旧T2の固定角追従の評価。後発の通常版の両肩・腕の評価には使えない |
| [通常版への統合試験](C:/workspace/remie/code/avator-player/artifacts/body-motion/player-integration/wave1/runtime/run-09/receipt.json) | 合成入力で明示校正、腕を下ろした姿勢、手の校正なしでの姿勢反映を確認。実カメラ未使用 | 本人が首をかしげたときの自然さ、静止中の呼吸・脱力の満足度は未確認 |
| [2026-10-27のv1.5登録](C:/workspace/remie/codex/astra-3d-modeling/output/releases/remie-v1.5-player/README.md) と [実行結果](C:/workspace/remie/codex/astra-3d-modeling/output/releases/remie-v1.5-player/runtime-result.json) | 長い作業パスと過去版の指クリップ不足を解消後、専用プロファイル付きで新規登録。既存6件は維持。Release Rendererで対象の読込・再読込・解放に成功 | この読込試験では有効な専用プロファイルIDが空。片目閉じの動作や見た目は未判定。v1.7を同じ経路で動かした結果でもない |

旧版でどの処理を再利用するか、Unity・Exporter・新Playerのどこへ割り当てるかは本調査では決めていない。
