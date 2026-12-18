# Wave 0 D　Stage・外部連携・診断

[計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[画面案](../../../screens/player-stage-phase5/_map.md) の main / framing / outputs / diagnostics と現行コードを静的に照合。以下は `apps/runtime-player/src` 基準。Wave 0 は設計のみ。実行試験・実環境への反映なし。

**独立レビュー判定　設計承認（2回目）。** Gnomeの調査と独立Review-Sylphの照合により、起動・終了、機密URL、計測・撮影の5条件を追加し、再照合で確認済み。実装の合否は後続Waveで判定する。

## 既存操作と移行先

| 現行の主な根拠 | 移行先・維持する挙動 |
|---|---|
| `control/{overview-page,stage-page,live-controller-page,three-d-preview-panel}.tsx` | 小窓と設定から Stage を表示・再表示。構図・配信枠で姿別パン・ズーム値、初期化と倍率を保つ中央寄せ。直接操作は既存 Stage のドラッグ・ホイールに限定。本人3Dでは Unity プレビューを再表示でき、×で隠しても Spout2 継続。 |
| `main/stage-view-bridge-handlers.ts`、`control/stage-png-capture-panel.tsx` | 構図・配信枠の2D詳細に窓の位置・寸法・描画、配置開始/終了とクリック透過の排他、最前面、透明背景・窓タイトルの確認とコピー、窓の保存先・更新・警告。位置・寸法・最前面を復元し、配置・クリック透過は窓の再生成時に解除。トレイ・アプリメニューから透過解除を維持。読込済みかつ窓がある時だけStage実画素の透過PNG撮影、処理中は重複不可。失敗表示・再試行、保存先フォルダを開く。 |
| `control/outputs/stage-frame-controls.tsx`、`shared/stage-frame.ts`、`main/outputs/output-frame*.ts` | 同画面でStage共通の片側余白と出力解像度、描画→出力寸法、下書き破棄・明示適用・再読込。既存の等比・整数制約と有効な非定型値を保ち、`outputs/frame.json` の読込・外部変更エラー時は上書きを止める。送信・保存失敗時は旧枠への復旧を試み、復旧失敗も表示。再読込時も未反映の下書きを保持。 |
| `control/outputs/output-panel.tsx`、`control/browser-source-output-panel.tsx`、`main/outputs/output-manager.ts` | 小窓に両出力の実状態と異常。外部連携で各出力を独立に開始・停止、失敗時に再試行・状態再取得。保存警告と稼働エラーを分離。`outputs/{browser,spout2}.json` を復元し、未設定時はBrowserのみON。Spout2送信名を維持・コピー。Browser Sourceは一時ポートの注意と戻し方、推奨OBS寸法・設定案内を残す。3D中は稼働しても透明、2D復帰で再描画。 |
| `control/channel-page.tsx`、`main/controllers/autonomous/channel-bridge-handlers.ts` | 相方限定。小窓と外部連携に停止・待受・接続・失敗、手動開閉と再試行。外部連携で起動時設定を変更。ChannelとBrowserのURLは一時ポートでも初期マスク、取得時のみ表示・コピー可。診断の接続情報にプロトコル版、上書き中のスロット・値・残TTL、接続/切断/受理値/拒否コードの履歴（最新順20件、起動中のみ、既存の診断ログとは別）。 |
| `control/{performance-diagnostics-page,input-diagnostics-panel}.tsx`、`control/performance-diagnostics-report.ts` | 診断にStage/Browser/両方、10/30秒、開始・途中終了・消去、試料数、結果プレビューとコピー。入力受信、反映（`appliedLiveFrameFps`）、描画を先に示し、対象別の処理時間・Stage Motion・モデル・接続、Browser要求・心拍・WebGL2・ソース時刻FPS・ローカル描画の一時停止を詳細に残す。未取得と0を区別しUnityの値に2D計測を流用しない。本人のみ受信情報・ハンドシェイク・生の解析結果とBlendshape一覧・正規化・警告の展開と入力診断コピー。診断・履歴・通知にはURLの秘密情報を含めない。 |

## 起動と実装境界

- D が `main/stage/stage-channel.ts` で自律側だけ一度開放。起動設定はスロット別で未設定時ON、変更は次回起動から。既存 `channel/channel-config.json` のトークン・優先ポートを保持。設定の破損・読込不能時は上書きも自動開放も行わず、再読込可能にする。開放失敗はStageを止めず、継続表示して明示再試行。優先ポート競合による一時ポート待受は成功扱い。切断した接続の上書きを解放し、最後の切断で待受に戻る。手動停止後は自動再開しない。Cockpitや配信を起動しない。
- A が窓、トレイ、共通preload・送信元検証と通知ヘルパーを所有。D は `preload/channel-bridge-*` と各担当IPCを接続。Channelの取得・開閉とStage表示は両窓、`channel.setAutoOpen(enabled)` は設定窓専用。旧設定操作はW3で設定窓に限定し、Stageからの報告は専用経路。再取得と通知で同期し、古いrevisionの応答を破棄。W2以降、小窓の取得・通知・操作結果から認証付きURLを除く。W1でDが中断時にも冪等な終了処理を提供し、Aが `runtime-player-stage.ts` の `disposeOutputs` で完了を待つ。W2にDが `control/integration/index.ts` から ChannelStrip / OutputSummary、W3に FramingPage / OutputsPage / DiagnosticsPage をAへ提供。
- B が姿別復元・モデル内差分・参照変更・Export再読込/復旧・撮影画像の選択、C が Stage Motion・深度校正・入力診断データを担当。D はW1に `main/stage/stage-output.ts` からCの `getMotionMirror` を `motion.update` へ接続する。従来2D方向を既定とし手動構図を変更しない。

## 検証条件

W1 は隔離データ・模擬待受で既存値、初期ON/OFF、読込/保存失敗、一時ポートでの成功と待受失敗、再試行、起動・停止・破棄の競合、手動停止後の窓再表示やモデル交換、履歴上限、解放と再起動、窓別権限を確認。W2–4 は二人同時、最小化・設定窓再表示・終了、長文と未接続、遅延応答、秘匿・コピー・キーボード、配信枠の競合・復旧、2D/3D往復、PNG、診断の欠測と実測、OBS/Cockpit・性能をEの隔離試験と照合する。

独立レビューで追加した再現条件は以下のとおり。

- 待受開始の前・途中や設定保存中に終了し、保存と解放の完了、遅延開始の無効化、旧ポートの再利用を確認。複数接続と残TTLの失効、反転切替前の遅延した動きの更新も確認する。
- Browserクライアント接続中の2D Stage休止は正常。最後の切断後2秒で最新の姿・方向・構図へ戻り、猶予中の再接続時は休止を維持。Spout2継続と対象別計測を確認する。
- PNGの実画素・透過・重複要求を確認。計測中の姿変更・画面離脱・窓破棄で古い計測を混ぜず片付け、結果は当時の対象と経過時間で識別する。
