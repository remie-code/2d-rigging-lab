# 現行 Runtime Player の機能と責務

2026-12-18。対象は `ai-native-live2d-editor` の `19d7a8e2`。調査開始時に `apps/runtime-player` と `packages` に作業差分なし。[2D・3D共通Playerの概念整理](../architecture/character-2d-3d-concept.md) で挙がった問いに対し、現行2Dのソース、テスト定義、既存記録を照合した。アプリ、テスト、実機は今回起動していない。以下の記述はこの版の実装についてのもの。

## 操作から見た全体像

**起動時に選ぶのは誰が動かすか、読み込むのは一つの Runtime Export。** 同じキャラクターに複数の姿や版を登録する台帳は、この経路にはない。顔入力と自律動作は別の仕組みで値を作り、どちらも読み込んだ2Dモデルのパラメータに変換して表示側に渡す。OBSのブラウザソースも描画を行う。

| 利用者の操作 | 主に処理する場所 | 受け渡すもの |
|---|---|---|
| 配信者用とチャッピー用のPlayerを開く | Electron main の [起動処理](../../../apps/runtime-player/src/main/runtime-player-main.ts) と [入力の組み立て](../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts) | 各プロセスに一つの役割、設定の保存領域、Control と Stage |
| 前回のモデルを開く、別フォルダを選ぶ | [Control](../../../apps/runtime-player/src/control/control-window-app.tsx) → preload 経由の IPC → [main の読込処理](../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-bridge-handlers.ts) | モデル定義、アトラス、テクスチャ、読込時刻 |
| 顔を動かす、またはCockpitから演技が届く | main のTracking系またはAutonomous系 | モデルのパラメータIDごとの値。画面の移動・拡縮は別経路 |
| 画面で確認する、OBSに映す | [Stage](../../../apps/runtime-player/src/stage/stage-window-app.tsx) と [Browser Source](../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts) | それぞれの描画環境で2Dの姿勢・揺れを評価し、透明背景に描画 |

## 1. 起動、モデルの選択、保存と終了

- [起動引数](../../../apps/runtime-player/src/main/profile-slots/role-launch-resolution.ts) の `--role` は `trackingHost` または `autonomousHost`。未指定時は[選択ダイアログ](../../../apps/runtime-player/src/main/role-composition/role-selection-stub.ts)から役割付きで再起動し、選択は記憶しない。起動後のモデル読込では役割を変えない。
- [設定スロット](../../../apps/runtime-player/src/main/profile-slots/slot-paths.ts) は `--profile` の名前で決まり、既定は [tracking-default と autonomous-default](../../../apps/runtime-player/src/main/profile-slots/host-role.ts)。`userData/slots/<slotName>` を保存先にする。[ロック](../../../apps/runtime-player/src/main/profile-slots/slot-lock.ts) はスロットごと。同名なら役割が異なっても並行使用できない。別スロットでも外部機器やポートまで自動分離される保証はない。
- Control は起動時に [lastRuntimeExportDirectory](../../../apps/runtime-player/src/main/startup-state/runtime-player-startup-state-document.ts) の復元を一度要求する。手動で開くことに成功したフォルダを一件保存する。失敗時は再試行または別フォルダを選べる。[読込](../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts) はmanifest、model、atlasの整合性、対応機能、単一テクスチャページのバイト数・ダイジェストなどを検証する。
- [切替](../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) は新しい読込に先立って `onRuntimeExportChanging` を呼ぶ。main は入力のモデル対応、調整値、差分選択、最新フレーム、Channelの書込先、ブラウザ側のモデルを解除する。読込失敗時も未読込状態に戻る。旧モデルの表示を保ったまま差し替える動作はここでは保証されない。
- [Live Controller](../../../apps/runtime-player/src/control/live-controller-page.tsx) のVariantsは、読み込んだモデル内の差分切替。[Variantのセッション](../../../apps/runtime-player/src/main/variant-controller/runtime-variant-session-state.ts) は読込時にモデルから作り直し、既定値に戻せる。人物を選ぶ機能とは別。
- [Controlを閉じると終了](../../../apps/runtime-player/src/main/window-management/control-window-recovery.ts)。Stage単独は閉じても再表示でき、トレイからControl表示、Stage復帰、クリック透過解除、終了が可能。`before-quit` で入力停止と保留中の設定保存を待ち、`will-quit` でサーバー停止を要求してスロットを解放する。保存処理は `Promise.allSettled` で待つため、終了したことだけでは保存成功を示さない。

### 「プロファイル」の単位

| 保存・照合する対象 | 実際の単位 |
|---|---|
| [入力校正](../../../apps/runtime-player/src/main/input-profiles/input-profile-store.ts) | スロット内の `profileId` と `activeProfileId`。その時点の正面を取り直す Look Forward は [入力セッション](../../../apps/runtime-player/src/main/input-session-state.ts) 内の一時基準 |
| [モデルへの対応](../../../apps/runtime-player/src/main/model-mapping-profiles/model-mapping-export-identity.ts) | 元のpackage IDとExportの指紋。package hashがあればそのハッシュ、なければID・revision・パラメータ署名から導出 |
| [Dynamics Tune](../../../apps/runtime-player/src/main/dynamics-tuning-profiles/dynamics-tuning-export-identity.ts) と [Physiology](../../../apps/runtime-player/src/main/physiology-profiles/physiology-export-identity.ts) | 別々のExport識別情報。前者は揺れの定義の署名も保持。後者の代替指紋はID・revisionから作る。いずれもPlayer側に保存 |
| [画面配置](../../../apps/runtime-player/src/main/window-state/window-state-document.ts) | スロットごとのウィンドウ位置・大きさ、Stageの基準変換、Stage Motion設定、最前面設定。モデルIDをキーにしていない |
| [ライブフレーム](../../../apps/runtime-player/src/stage/stage-renderer/stage-live-parameter-frame-match.ts) | package ID、revision、読込時刻で描画対象と照合。同じパッケージを読み直す場合も読込時刻を含む |

## 2. 配信者が動かす経路

1. [Input画面](../../../apps/runtime-player/src/control/input-page.tsx)で接続・切断、IP、FPS、最終パケット、校正状態を確認する。[iFacialMocap受信](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-udp-receiver.ts)はUDP 49983を既定とし、送信先を指定した場合は開始要求を送る。受信データを[解析](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-frame-parser.ts)し、[TrackingFrameに正規化](../../../apps/runtime-player/src/main/input-adapters/ifacialmocap/ifacialmocap-normalizer.ts)する。
2. [自動対応](../../../apps/runtime-player/src/main/live-mapping/runtime-export-auto-mapping.ts)は外部から書けるパラメータを抽出し、別名や表示名で[意味ごとの欄](../../../apps/runtime-player/src/main/live-mapping/semantic-slot-definitions.ts)に割り当てる。計算済み、非表示、読取専用は対象外。[Mapping](../../../apps/runtime-player/src/control/mapping-page.tsx)で対応や強さなどを確認・調整できる。
3. [publishLatestParameterFrame](../../../apps/runtime-player/src/main/model-mapping-bridge-handlers.ts) はモデル、最新のTrackingFrame、有効な入力プロファイルが揃うと計算を進める。欠けるとライブ値をクリアする。[createRuntimeParameterFrame](../../../apps/runtime-player/src/main/live-mapping/runtime-parameter-frame.ts) が頭の回転、視線、左右の瞬き、口の開き・笑みなどを校正範囲と一時基準から計算する。にっこり目には口角の信号を利用。母音対応が有効な場合は顔の特徴量から[母音を推定](../../../apps/runtime-player/src/main/live-mapping/vowel-lipsync-estimator.ts)し、口の開きと各母音でその結果を共有する。
4. [resolveSemanticSlotParameterValues](../../../apps/runtime-player/src/main/live-mapping/headless-slot-resolver.ts) が各値をモデルの可動範囲に合わせ、身体には追従の平滑化をかける。Body Xは頭の回転、Body Zは回転と位置の成分を用いる。ここで出るのは2Dモデル用の値で、肩や肘の三次元の関節姿勢は求めていない。

### 同じ接近動作から二つの結果が出る

| 出力 | 入力と処理 | 配信画面に起きること |
|---|---|---|
| Body Y | [頭の奥行きの校正](../../../apps/runtime-player/src/main/input-profiles/input-profile-head-position-normalization.ts)を使い、`body-y` は `-max(0, depth)` を基にモデルの範囲へ変換。位置・校正・書込先がない場合は値を送らない | 正面より後ろでは中立。前に出たときの顎と首、髪などの形はモデルに作り込まれた変形で決まる |
| Stage Motion | [Stage Motionの処理](../../../apps/runtime-player/src/main/stage-motion/stage-motion-runtime.ts) が同じ奥行きと左右位置から基準の表示変換へ移動・拡縮を加える | モデル全体の画面上の位置と大きさが変わる。OFFでもBody Yの計算は残る |

[自動テストの対象](../../../apps/runtime-player/src/main/live-mapping/body-y-forward-lean.test.ts)には戻りの遅れや入力欠落も含まれる。過去の[距離校正の測定](body-y-forward-lean-tracking-evidence.md)と[にっこり閉じ目の測定](closed-eye-smile-tracking.md)は、どの信号を利用したかの根拠になる。

## 3. チャッピーが動く経路

[入力の組み立て](../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)でTracking Hostは顔入力とマッピングを持ち、Autonomous Hostは[自律フレーム生成](../../../apps/runtime-player/src/main/role-composition/autonomous-frame-heart.ts)とChannelの重ね合わせを持つ。Tracking Hostに同じ自律動作が重なる構成ではない。

- Autonomous Hostはモデル読込時に周期処理を開始し、[生理動作](../../../apps/runtime-player/src/main/physiology/physiology-generator.ts)から瞬き、視線、頭、姿勢の基礎値を作る。外部命令がない時間も動作する。[Physiology](../../../apps/runtime-player/src/control/physiology-page.tsx)で調整できる。
- Cockpitとの境界は[Control Channelサーバー](../../../apps/runtime-player/src/main/control-channel/channel-server.ts)。既定の自律スロットは [17310](../../../apps/runtime-player/src/main/control-channel/channel-slot-ports.ts)。映像出力とは専用のポート、トークン、接続状態を持つ。[要求の検証と振り分け](../../../apps/runtime-player/src/main/control-channel/channel-request-dispatch.ts)が受け付けるのは値、時間変化、発話・発話ストリーム、モーション、ニュートラル状態。会話や発話可否の判断はこの処理の外側にある。
- [重ね合わせ](../../../apps/runtime-player/src/main/control-channel/control-channel-overlay-store.ts)はニュートラルや演技の進行を計算する。自律フレーム側は基礎値に有効な操作を重ね、Trackingと共通の `resolveSemanticSlotParameterValues` を通し、さらにモデルパラメータへの演技を反映する。期限や解放処理があるため、最後に受けた値を常に維持するものではない。
- 画面の動きには合成後のBody X・Z由来の [Stage Presence](../../../apps/runtime-player/src/main/presence/stage-presence-drive.ts) と演技由来の縦移動・拡縮がある。配信者の頭の実測値を使うStage Motionとはここが異なる。

## 4. 描画、OBS、運用中の確認

[main](../../../apps/runtime-player/src/main/runtime-player-main.ts) の `liveParameters.publishFrame` はライブ値をローカルStageとBrowser Sourceに配り、表示変換も更新する。ローカルはElectron IPC、ブラウザはループバックのHTTPとWebSocketを使う。

- **OBSに渡る内容**　[通信形式](../../../apps/runtime-player/src/preload/browser-source-transport-contract.ts)はモデル一式、テクスチャのバイト列、最新パラメータ、差分選択、揺れの調整値、表示状態を含む。配信側の[クライアント](../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-client.ts)が開いたページで描画する。現行のこの経路には完成映像の転送やSpout送信はない。
- **描画の担当**　両方の表示先が[共通のCanvas描画処理](../../../apps/runtime-player/src/stage/stage-renderer/static-stage-canvas-renderer.ts)を使う。[姿勢評価](../../../apps/runtime-player/src/stage/runtime-evaluation/runtime-export-pose-evaluator.ts)と[描画入力の生成](../../../apps/runtime-player/src/stage/stage-renderer/evaluated-runtime-export-stage-scene.ts)で `runtime-core` の[揺れ計算](../../../packages/runtime-core/src/dynamics-evaluation.ts)などを使い、`render-core` と `render-webgl2` で描画する。[Dynamics Tune](../../../apps/runtime-player/src/control/dynamics-tune-page.tsx) の調整値はmainから両表示先に配られる。各表示先が描画するため、同じ画像が常に同時刻に出ることまでは意味しない。
- **二人分の接続**　[ブラウザ設定](../../../apps/runtime-player/src/main/broadcast-source/browser-source-config-store.ts)はスロット別。[ポートの基準](../../../apps/runtime-player/src/main/broadcast-source/browser-source-url.ts)は127.0.0.1の17308。既定のTrackingは17308、Autonomousは17309を希望し、任意名のスロットでは初回に空きポートを選ぶ。URLに認証用トークンを含む。役割ごとにOBS側の接続先を持てる。
- **プレビューと復旧**　ブラウザクライアントの接続中は[ローカルのライブ表示を休止](../../../apps/runtime-player/src/main/broadcast-source/local-preview-live-render-suspension.ts)。入力処理とブラウザへの送信は続く。接続数がゼロになって既定2秒後にローカルを復帰させる。ページが生きている場合、ソケット切断後にクライアントが既定1秒で再接続を試み、接続時に再同期を要求する。モデル切替時の無表示期間やOBS側のページ自体の復旧まで保証する機能ではない。
- **操作と診断**　[Stage](../../../apps/runtime-player/src/control/stage-page.tsx) は拡縮・移動、中央揃え、最前面、クリック透過、復元状態を扱う。[PNG保存](../../../apps/runtime-player/src/main/stage-png-capture/stage-png-capture-bridge-handlers.ts)はStageウィンドウに撮影を要求する。[入力診断](../../../apps/runtime-player/src/control/input-diagnostics-panel.tsx)、[Browser Source](../../../apps/runtime-player/src/control/browser-source-output-panel.tsx)、[Channel](../../../apps/runtime-player/src/control/channel-page.tsx)、[性能診断](../../../apps/runtime-player/src/control/performance-diagnostics-page.tsx) はそれぞれ入力、表示先、外部指示、処理の計測とレポート出力を確認する入口。

## 5. 確認できる範囲

役割・保存・描画の境界には、[起動引数](../../../apps/runtime-player/src/main/profile-slots/role-launch-resolution.test.ts)、[表情](../../../apps/runtime-player/src/main/live-mapping/closed-eye-smile.test.ts)、[自律とChannelの合成](../../../apps/runtime-player/src/main/role-composition/autonomous-frame-heart-channel-overlay.test.ts)、[Stage Motion](../../../apps/runtime-player/src/main/stage-motion/stage-motion-runtime.test.ts)、[Browser Source再接続](../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-client.test.ts)、[終了処理](../../../apps/runtime-player/src/main/window-management/control-window-recovery.test.ts)などのテスト定義がある。今回の実行結果ではない。

既存の[映像出力の観測記録](broadcast-capture-paths.md)は当時のOBS・ブラウザ・ローカルの描画間隔等を扱う。過去の利用者による確認は次の2件に残っている。

- [Body Yの実機確認](../implementation/reviews/body-y-forward-lean.md#実機確認)では、顔を寄せて戻す際の追従と造形を採用した。前傾時に首裏の襟がわずかに崩れる点は許容した。
- [にっこり閉じ目の利用者確認](../implementation/reviews/closed-eye-smile-tracking.md#利用者確認)では、通常の発話の「い」で目元の変化がほとんど気にならず、少し笑ったときに狙いどおりにっこり閉じ目になる反応を採用した。

今回の調査で実機検証は行っていない。これらの根拠からは、現行版での二人同時運転時の負荷、OBSでの切替中の連続性、3Dとの設定互換性や揺れの一致は判定できない。
