# Phase 5　操作の移行表と比較手順

[操作の合意](../../architecture/stage-phase5-decisions.md)・[Wave計画](../../implementation/orchestration/player-stage-phase5-plan.md)・[画面案8枚](_map.md)・[窓と部品の基準](ui-basis.md)

W0で改訂 `13fb3996` の旧9ページ（`control-window-shell.tsx`）と操作の接続先（`control-window-app.tsx`）を照合した。表内の旧ファイル名は当時の `apps/runtime-player/src/control/` を基準とする。詳細は[名簿の競合と復元](../../implementation/reviews/player-stage-phase5/w0-b.md)・[入力と向きの基準](../../implementation/reviews/player-stage-phase5/w0-c.md)・[Stageと接続の例外](../../implementation/reviews/player-stage-phase5/w0-d.md)・[検証記録](../../implementation/reviews/player-stage-phase5/_map.md)を参照。

W3の入口は[小窓](../../../../apps/runtime-player/src/control/compact-player.tsx)・[設定ナビ](../../../../apps/runtime-player/src/settings/settings-window.tsx)。[人物とモデル](../../../../apps/runtime-player/src/control/selection/character-page.tsx)・[トラッキングと動き](../../../../apps/runtime-player/src/control/motion/index.ts)・[構図と配信枠](../../../../apps/runtime-player/src/control/integration/framing-page.tsx)・[外部連携](../../../../apps/runtime-player/src/control/integration/outputs-page.tsx)・[診断](../../../../apps/runtime-player/src/control/integration/diagnostics-page.tsx)から各操作をたどれる。

## 起動と日々の操作

| 旧入口 | 移行先・担当 | 確認する条件 |
|---|---|---|
| タスクバー・役割選択・Control | 役割別の小窓、歯車で独立した設定窓 A | 二人を独立起動。自動最小化なし。最小化・設定の閉じ直しでも入力、出力、描画を継続。メインの×はそのPlayerだけ終了 |
| [トレイ・アプリメニュー](../../../../apps/runtime-player/src/main/window-management/runtime-player-tray-menu.ts) | 小窓再表示・Stage表示・クリック透過解除・終了 A/D | トレイのクリックでも復帰。役割とモデルを識別し、他方の窓を操作しない |
| ヘッダー、Overview、Live Controllerの状態・Retry Input Check | 小窓の要約、設定の該当箇所・診断 A | 役割外の項目は省く。能力照会失敗は再照会。読込中・未接続は位置を保ち理由を表示。窓の再表示や遅い初回応答で最新状態を戻さない |
| Character / Model / Show on Stage（`selection/character-selection-panel.tsx`） | 小窓の人物・衣装選択、キャラクターの切替 B | 同名も区別。本人は人物ごとに直近の2D⇄3Dへ一手で戻る。相方は2D再生のみ。通常は現在の姿だけ。読込中・失敗・未保存時は要求／表示／保存の差、選択再試行とStage設定再保存を区別 |
| Connect Input、Disconnect、Look Forward | 本人の小窓とトラッキング C | 停止／受信待ち／受信中／途絶／失敗を区別し、手動で開始・停止・再試行。正面合わせは手動のみ |
| Overview → Channel → Open / Close | 相方の小窓と外部連携 D | 停止／接続待ち／接続済み／失敗と再試行。待受だけでも正常。Cockpitや配信を自動起動しない |
| Focus Stage、Show 3D Preview（`three-d-preview-panel.tsx`）、Outputs | 小窓のStage表示と出力別状態、設定ナビのStage表示 A/D | 2DはStageへ、3DはUnity再表示。3Dの×は非表示だけでSpout2継続。設定窓にプレビューを増やさない |

本人の自動受信と相方の自動待受を初期ONとし、各設定のOFFも復元する。設定破損時は上書きと自動開始を避け、再読込できること。手動停止後は同一起動内の窓再表示・姿変更・接続相手の復帰で再開しない。実状態と起動設定を別々に確認する。

## 設定の移行

通常の設定変更は自動保存。反映前の失敗と反映後の未保存を区別し、対象・理由・再試行を残す。入力中の値や古い応答で保存成功を表示しない。

| 旧入口 | 移行先・担当 | 引き継ぐ操作と例外 |
|---|---|---|
| Overview（`overview-page.tsx`）、ヘッダー、Mapping、Stage の Open Export / Retry Restore | キャラクター B | 2Dの新規・別の書出しを開く、同じIDの再読込、起動時復元の再試行、フォルダ全文・モデル・描画要素数・メッシュ数・エラー詳細。3Dからも2Dを開ける |
| New character / Add a model | キャラクター B | 人物追加と既存人物への追加を分け、名前・種別・2D書出し／3Dマニフェスト選択、登録・再試行、共有一覧更新・読込再試行。相方からも3D登録可 |
| 共有名簿の管理を拡張 | キャラクター B | 人物・モデルの改名／登録解除、同じ種別・packageIdで参照切れを修復。実体は残す。自Stageの最後の1件は明示的に表示終了後に解除。他Stageで読込・表示中は解除・参照変更を拒否し切替を案内。人物画像は任意画像・Stage撮影PNG・未設定の代替表示 |
| Live Controller → Variants（`live-controller-page.tsx`） | キャラクター B | 両役2Dのモデル内差分を単一選択・複数切替・モデル既定へ戻す。セッション内の変更。差分なし・旧形式・未ロードを区別 |
| Input → Source / Profile（`input-page.tsx`） | 本人のトラッキング C | 受信停止中にUDPポート・任意iPhone IPを編集。自動受信、ローカルIP・送信元・fps・最終受信、保存プロファイル選択・一時既定・警告。2Dと3D共通の動きの左右反転はここだけ |
| Start Calibration / Input Calibration | 本人のトラッキング C | 2D正面は今回限り。全項目・不足のみを選択。個別校正／再校正は保存プロファイルの頭部位置だけで、左右→前後の順。命名・進捗・記録・次へ・保存・取消。3D中は2D校正を出さない |
| 3D Look Forward（`three-d-calibration-status.tsx`） | 本人の小窓・トラッキング C | 顔追跡と実行可否、正面静止、再試行、保存先を表示。保存プロファイル別に復元し、一時既定なら今回限り。失敗時は有効な前回値を維持。読取失敗時は既存ファイルを保全し、別の保存プロファイルか一時既定へ案内 |
| Mapping / Open Mapping（`mapping-page.tsx`） | 本人2Dの動きの調整 C | 準備状況からモデル・接続・校正へ。各枠の対象・未割当・有効・反転・強さ、身体の遅れ、body-zの回転／位置別反転・強さ、母音同期。部位初期化と自動割当へ戻す操作を区別。保存再試行 |
| Motion Safety、Stage Motion（`stage-motion-panel.tsx`） | 本人2Dの動きの調整 C | 有効、水平追従・奥行倍率それぞれの強さ／上限／反転、不感帯・反応、奥行校正への入口。手動構図とは別に保持 |
| Dynamics Tune（`dynamics-tune-page.tsx`） | 両役2Dの動きの調整 C | 揺れものの群別に入出力・警告、有効、出力倍率・長さ・上限・減衰・重力、群の初期化、保存再試行。未ロードと対象なしを区別 |
| Physiology / Open Physiology（`physiology-page.tsx`） | 相方の動きの調整 C | 瞬きの頻度・規則性・速さ・二度瞬き、視線のカメラ注視・動き・滞留、頭の揺れ・追従、姿勢の揺れ・座り直し、発話の明瞭さ、Stage Presenceの有効・強さ。両端の意味、部位初期化、保存再試行 |
| Stage → View（`stage-page.tsx`）、Live Controller → Center Model | 構図・配信枠 D | Stage上でドラッグ・ホイール。姿別の位置・倍率表示、中央に戻す／初期化。相方の自律動作による一時変位を保存構図に混ぜない |
| Stage Window / Local Preview / Window Auto Save | 構図・配信枠、診断 D | 2D窓の位置・寸法、配置開始／終了とクリック透過の排他、最前面、タイトルコピー、透明背景・描画・保存先／時刻／警告。窓枠・最前面を復元し配置とクリック透過は一時扱い |
| Thumbnail Capture（`stage-png-capture-panel.tsx`） | 構図・配信枠 D | 読込済み2Dと生存中のStageで実画素の透過PNG保存・フォルダを開く。撮影中の重複防止。3Dでは撮影と2D窓操作を省く |
| Overview → Stage Frame（`outputs/stage-frame-controls.tsx`） | 構図・配信枠 D | 同じStageの全姿に共通。片側余白と解像度を別に選び、現在値と変更先を表示。明示適用・破棄・失敗時の再読込。編集中の差と非定型の有効値を保持し、無効寸法を丸めない。外部変更時は上書き停止、送信・保存失敗時は旧枠への復旧結果も確認 |
| Outputs（`outputs/output-panel.tsx`）、Browser Source Output（`browser-source-output-panel.tsx`） | 外部連携・診断 D | Spout2／Browserを独立に開始・停止・再試行・状態再読込。保存警告、送信名・URLの確認とコピー、代替ポート、推奨寸法、接続数・要求・起動・心拍・WebGL2・最終フレーム・描画時間。3D中も有効なBrowserは2D復帰まで透明 |
| Channel（`channel-page.tsx`） | 相方の外部連携、診断の接続情報 D | 外部連携で自動待受、開閉、URL確認・コピー。診断でプロトコル版、上書き枠・値・残時間、今起動中の接続／切断／受理／拒否コードを新着順に直近20件。各URLは初期マスクし、小窓・診断コピー・通知に含めない |
| Input Diagnostics（`input-diagnostics-panel.tsx`） | 本人の診断 D/C | 展開・折畳み・コピー。通信、ハンドシェイク、件数・不正パケット、時刻、生データ・解析・正規化結果と警告。入力→反映→描画のどこで止まったかを区別 |
| Performance Diagnostics（`performance-diagnostics-page.tsx`） | 診断 D | Stage／Browser／両方、10秒／30秒、開始・途中終了、標本数・対象可否・比較条件・結果表示・コピー・消去。反映は[appliedLiveFrameFps](../../../../apps/runtime-player/src/control/performance-diagnostics-report.ts)。未計測・対象外を0と扱わない |

## Eの確認手順

**W1　隔離と保存。** [Phase 4の隔離手順](../../../../experiments/player-stage-phase4/verify/runtime/README.md)を基に候補と複製の台帳を照合する。二人は試験用の共有名簿と別スロットを使い、Unity保存先、送信名簿、接続先、認証情報を通常環境から分離する。自動開始前に試験ポートを確定し、旧ランナーの手動開放・入力停止前提を改める。起動ON/OFF、手動停止、失敗・再試行を別試行にする。Channelのポート競合は代替ポート成功もあるので失敗を別途注入する。

[保存照合](../../implementation/reviews/player-stage-phase4/w4-b.md)に倣い、旧v1/v2、未登録、破損、二重更新、再適用を試す。旧読取で拒否される空文書と新規の空状態を分ける。変更対象以外はハッシュ一致、更新文書は許容した項目以外のJSON一致を、起動・切替・復帰・終了・再起動で検査。解除済み登録が旧復元経路から復活せず、他方の選択、両者の構図・校正・割当・動作・出力・接続設定とモデル実体が保たれること。

**W2〜4　画面。** 隔離テストで窓種別と機能を識別し（A案は `runtimePlayer.windows.getContext()`）、固定した登録・状態とフォント読込完了後に窓ごとの画像、倍率、作業域、各操作の座標とフォーカスを自動取得する。歯車連打でも設定窓は同じ起動枠に1つ。W2は両小窓と設定窓の実装画像を本人に共有し、大幅な乖離がなければ返信を待たない。W3は表の全操作を入口から実行し、即時反映・再表示・再起動で照合。W4は8案と実装を対応付け、同じ表示幅で並べて配置・余白・書体・配色・アイコン・優先順位を独立比較する。モックの仮値、物理画素数、小窓の反転は一致条件から除く。

Windows 100／125／150%を比較候補に、標準寸法（本人440×332、相方440×256、設定1000×656 DIP）と縮小時（820×560目安・作業域優先）で、空・大量・同名・長文、未接続・読込中・保存失敗・再試行、タブ変更、通知を再現する。

- 画面名・役割でモックと候補PNGを対応させ、倍率・状態・差分つきの対照表を自動生成する。要素の矩形をDIPに揃え、ナビ・主操作の基準位置と状態間のずれ、重なり、親枠からのはみ出し、全体のスクロール量を自動検査。算出スタイルの背景・文字・選択色と寸法を[UI基準](ui-basis.md)に照らし、差のある箇所を対照表に示す。
- Tab往復・矢印・Enter／Space・Escで全文への到達、選択、フォーカスの可視性と復帰を確認。操作不能、誤表示、主要な見た目の差は修正後に同条件で再取得する。

**W4　録測と向き。** [隔離録測](../../implementation/reviews/player-stage-phase4/w2-c.md)と同様に、別複製で保存プロファイルのまま録測1の正面と2の動作をループバック再生。初回と再起動後に本人2D→3D→2Dを通し、送受信件数・送信元、ライブ受理数、同じ割当と値の変化、ローカルとSpout2の画像差、3D校正の復元を照合する。旧試行は18枠で復帰後も更新。件数だけで向きは判定できない。

W1から録測2・7と左右既知の合成入力で、同一時点の従来2D・候補2D・Unity投影を共通反転の両状態と個別反転の有無で比較。録測3は追跡喪失と復帰に限る。初期方向は有効な保存校正を複製した従来2Dを基準にし、一時既定は別に測る。鏡では本人右が画面右。顔の向き・傾き・視線・横移動・体・肩の符号を値と描画で照合し、上下・奥行・瞬きの開閉、髪や衣装の非対称、手動構図と既存の個別値を保つ。物理は動きに追従すること。

**W4　二人と性能。** GPU計測は直列。[隔離主試験](../../implementation/reviews/player-stage-phase4/w2-c.md)の本人Spout2のみ1080×1280、相方Browserのみ1080×1920を再現。受信機を維持し、切替ごとに旧像、不在／透明、新像の時刻と送信元を記録。旧試行の初回不在等から新像までは順に4.067秒、3.357秒。取得後0.5秒からの5秒窓で3Dは描画・送信各300回、静止2Dは新規送信なし。保持画像の再取得を更新数に含めない。

- 同じ制御クライアントと専用Browserで接続継続、応答・履歴、ライブ件数・最大間隔、描画差、本人終了後だけの進行を確認。Browser接続中のローカル2D休止は正常で、最終切断から2秒後の復帰を確認。終了時に送信名、ポート、ロック、専用子プロセスが解放されること。[旧ランナー](../../../../experiments/player-stage-phase4/verify/runtime/run.mjs)の背景抑制解除付き試行とは別に、通常の起動引数で最小化中の進行を測る。
- [OBS比較](../../implementation/reviews/player-stage-phase4/w4-c.md)は手法のみ参照。通常名専用受信機を使わず、隔離先で実プラグインの受信、原寸の透明・中間・不透明画素、モード3の白黒合成と配置を照合。旧結果は白黒原寸RGB差0、配置の枠外漏れと2階調超の差0。専用受信機とCockpit共通クライアントで確認できる範囲を本体画面・実配信と区別する。
- 動作中は[30秒比較](../../implementation/reviews/player-stage-phase3/w5-f.md)に沿い録測7の1,800件、同じ機材・モデル・出力・窓状態で旧版と候補を反復。描画、送信、重複を除く受信のfps、間隔・欠落、CPU・メモリを分ける。静止試験と混ぜず、過去の単発値を閾値にしない。更新停止、接続断、設定消失、同条件の旧版のばらつきを超えて再現する性能低下は原因と再試験結果が揃うまで合格にしない。未測定条件は明記する。

W4までは通常環境を更新しない。実データ、録測、私用の画像、ビルドは追跡外に置く。W5は[復旧記録](../../implementation/reviews/player-stage-phase4/w4-a.md)を参照し、最新状態を再退避して別復元と適用予行を行う。稼働中は強制終了しない。
