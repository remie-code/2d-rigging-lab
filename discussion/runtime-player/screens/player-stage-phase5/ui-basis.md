# Phase 5　小窓と設定窓の実装基準

[画面案8枚](_map.md)・[操作の合意](../../architecture/stage-phase5-decisions.md)・[Wave計画](../../implementation/orchestration/player-stage-phase5-plan.md)

Wave 0で決める実装基準。寸法と色は画面案から起こした初期値で、Wave 2・4の比較で調整する。人物、画像、数値、送信名、接続状態は実データから表示する。

## 窓と共通部品

寸法はWindowsのDIP、余白と文字は等倍のCSS px。タイトルを含め、開いているページや通信状態で窓の大きさを変えない。

| 窓 | 標準寸法 | 上からの配置 |
|---|---|---|
| [本人](main.png) | 440×332 | タイトル40、人物108、受信54、正面合わせ76、出力とStage表示54 |
| [相方](main.png) | 440×256 | タイトル40、人物108、Cockpit接続54、出力とStage表示54 |
| 設定 | 1000×656 | タイトル40の下に左ナビ260と本文。左は現在の人物・種別、ページ一覧、下端の「ステージを表示」。右は余白28、見出しと操作、本文、下端の保存状態 |

- 旧Controlの1040×760をそのまま小窓に復元しない。位置は表示先の作業域内に補正し、Stageの座標と寸法は維持する。設定は820×560を縮小の目安とし、作業域がさらに狭ければ収まる方を優先。ナビ幅を208、余白を16まで詰める。通常は全体をスクロールせず、一覧と展開した詳細だけを縦スクロール。狭い場合も見出しと下端を残して本文内でスクロールする。
- 背景 `#14161b`、タイトル・ナビ・小窓下端 `#252830`、区切り1px `#50545d`。本文 `#f6f7fa`、補足 `#b8bfca`。主操作はミント `#58edc6` に濃い文字、選択は暗い緑 `#22463f` にミントとチェックまたは下線。副操作は細枠、警告・失敗は記号と日本語を添える。
- 日本語のシステム書体で見出し28、人物名24、本文16、補足14。行高48を基準に、左にラベルと説明、右に状態・選択欄・スイッチ・ボタンを揃える。入力とボタンは高さ34以上、角丸6、間隔8〜16。Lucideの線アイコン20、単独ボタンにも操作名を付ける。タイトルの余白だけでドラッグし、歯車・最小化・閉じるは独立して押せる。

## 各画面への適用

| 画面 | 操作と状態 |
|---|---|
| 小窓 | 丸い画像か代替表示、人物名から人物・衣装を選択。本人の2D／3Dは各種別で直近の姿に戻す。相方は2D表示のみ。受信または待受の開始・停止・再試行は状態行、本人の「正面に合わせる」は専用行の主操作。出力は両系統の稼働・異常を要約し、Stage表示は常に右端。 |
| [キャラクター](characters.png) | 見出しの「キャラクターを追加」と人物展開内の「モデルを追加」を分ける。使用中／切替、編集・その他のメニュー、一覧更新を配置。空なら追加、読込失敗なら再試行を案内。登録解除時は対象を明示し、モデル実体を残す。 |
| [トラッキング](tracking.png) | 本人のみ。入力と自動受信、プロファイルと校正、2D・3D共通の「動きを左右反転」の順。反転はこの面だけ。2Dの今回限りの正面合わせと3Dの保存先を区別する。 |
| [本人の動きの調整](motion.png) | 表情・体の動き・揺れもののタブ、部位選択、スライダーと数値、対象部位だけの初期化。個別割当と反転の値を保つ。 |
| [相方の動きの調整](partner.png) | ふだんの仕草・口の動き・揺れもの。本人と同じ調整欄で対象を切り替え、視線などは両端に「少なめ／多め」「短く／長く」を添える。 |
| [構図・配信枠](framing.png) | 「このモデルのみ」の構図と「ステージ共通」の配信枠を分ける。位置・拡大の直接操作とプレビューは既存Stageに集約。左右の余白と解像度は別々に選び、描画範囲→出力寸法の下に「元に戻す」「配信枠を適用」を並べる。 |
| [外部連携](outputs.png) | Spout2とBrowser Sourceごとに状態、スイッチ、送信名またはURLとコピー。URLは初期マスクし、明示操作で表示。相方はChannelの自動待受と接続操作も扱う。 |
| [診断](diagnostics.png) | 対象と計測、結果コピー、入力・反映・描画の要約、時間・接続・モデルの詳細を順に配置。未計測や対象外を実測ゼロと区別する。 |

## 操作中の表示

- 名前とパスは可変列を `min-width: 0` とし、1行で省略。隣の種別、状態、操作幅を確保する。選択欄や詳細をクリックまたはキーで開くと全文を折り返して読める。fpsは等幅数字。URLや認証情報は省略表示の補足、通知、診断コピーに含めない。
- Tab／Shift+Tabは表示順、選択中のナビは `aria-current`、タブは矢印で移動。Enter／Spaceでボタン、矢印でスライダーを操作。Escで最前面のメニュー・ダイアログを閉じ起点へ戻す。ダイアログ中はフォーカスを内部に保つ。フォーカス枠は2px、スクロール内でも見える位置に出す。
- 役割外の項目は省く。読込中や未接続で使えない操作は位置を保ち、理由を隣に示す。本人の受信待ち・受信中・途絶、相方の停止・接続待ち・接続済み・失敗を区別する。待受だけでも正常。接続と出力の実状態を起動設定のON／OFFから推定しない。
- 通常の変更は自動保存。配信枠だけは編集中の値を適用まで保持し、「元に戻す」で最新の適用値へ戻す。対象ごとに反映と保存を区別し、最新の書込完了後にだけ「保存済み」。反映済みで保存失敗なら「未保存」、読込や適用失敗なら「未反映」とし、対象・理由・再試行を該当行か下端に残す。成功などの一時通知はレイアウトを動かさないトーストで伝える。

## 状態の所有者と窓の寿命

- Electron mainの `createRuntimePlayerStage` が起動枠ごとに選択、構図、校正、動き、入出力、保存と終了処理を持つ。人物・モデル登録とサムネイルは共有名簿が持つ。別Stageからの名簿更新は再読込で取り込み、他方の表示中の姿を勝手に切り替えない。各窓が持つのは選択中のページ、展開、編集途中の値、通知など。人物欄は `displayedModelId` と `displayedKind` を基準にし、要求・表示・保存のずれだけを警告する。
- タスクバーと役割選択から独立起動し、小窓を表示。歯車で同じ起動枠に設定窓を1つだけ作り、連打・再表示は既存窓の復元とフォーカスにまとめる。設定を閉じると購読と窓の紐付けだけを解除。どちらを最小化してもStage、入力、待受、出力は継続。小窓の閉じる操作は当該Playerの既存の終了処理に合流し、設定窓も閉じる。
- 現行の `ControlWindowApp` はマウント時に `restoreLastDirectory` を予約する。Wave 2で旧UIが残る間も復元は小窓側で起動ごとに一度だけ実行する。窓種別が確定してから描画し、設定側で旧Controlをマウントしない。設定の再表示、ページ移動、再購読で自動受信・待受・復元を再実行しない。手動停止はその起動中維持する。
- トレイとアプリメニューの `Show Control Window`、`Focus Stage`、`Disable Click-through`、`Quit Runtime Player` を維持。クリック透過中のみ解除を有効にする。入力機能の照会失敗時は共通の「入力を再確認」（旧 `Retry Input Check`）で再取得し、失敗を役割の判定に使わない。

## Wave 1のIPCと同期

起点は `apps/runtime-player/src/`。Aが `main/window-management/control-ipc.ts` を用意し、各領域のハンドラーから使う。

| 契約 | 呼出条件 |
|---|---|
| `bindSettingsWindow(controlWindow, settingsWindow) → () => void` | 設定窓をロード前に登録。閉鎖・ロード失敗・終了で解除し、旧窓の解除が新しい紐付けを外さないようにする。 |
| `assertControlSender(event, controlWindow, scope) → BrowserWindow` | 読取と変更の両方で実行。許可した生存窓の `webContents` と `event.sender` が同一で、`event.senderFrame` が存在し、その窓の現在の `mainFrame` と同一のときだけ呼出元の窓を返す。ダイアログの親はこの窓。非同期選択後は変更前にも再確認する。 |
| `sendControlEvent(controlWindow, channel, payload, scope?) → void` | 第4引数は `both`（既定）、`control`、`settings`。同じ起動枠の生存中の対象窓に配信する。共通の状態変更だけを両窓へ送り、Stageの描画データは対象外とする。 |

- `scope` は小窓専用 `control`（設定を開く、起動時復元）、設定専用 `settings`（登録編集、各種設定の変更）、共用 `both`（状態、姿切替、受信・待受操作、正面合わせ、Stage表示など）。旧設定操作のみWave 2まで `both` を許し、Wave 3で `settings` に絞る。新規の設定専用操作は最初から `settings`。Stageからの描画報告や撮影応答は現行Stageの送信元を別途検証し、共有の読取は必要な呼出元だけ許可する。モックにも送信元を必須とし、子フレーム、破棄済み窓、別窓、送信元欠落を拒否する。
- Wave 2からChannelとBrowser Sourceの詳細取得は設定窓に限定。小窓への初期取得・操作応答・変更通知はすべてmain側でトークン付きURLを除いた要約にし、詳細通知には `settings` を指定する。
- 新設案は `runtimePlayer.windows.getContext()` で `{ surface: "control" | "settings", capabilities: { tracking: boolean, channel: boolean } }` を取得。`openSettings()` は小窓のみ、`minimize()` と `close()` は自身だけを操作する。操作対象の窓IDをrendererに指定させない。機能の有無はmainの構成から返し、表示専用の `RuntimePlayerHostRoleIdentity` を権限判定に使わない。
- 両窓とも状態変更を購読してから初期値を取得。新しい `revision` を優先し、版のない取得では要求後に通知を受けた旧応答を捨てる。再表示で最新値を取得し、解除後の応答を無視。保存失敗を含む状態変更は両窓に反映し、編集中の配信枠と実際の適用値を混同しない。

## 実装ファイルの分担

| 担当 | Wave 1以降の書込範囲と接続点 |
|---|---|
| A | `main/stage/{runtime-player-stage,stage-windows}.ts`、`main/window-management/`、`main/{placeholder,live-parameter}-bridge-handlers.ts`、`preload/runtime-player-bridge{,-contract}.ts`、`control/control-window-{app,shell,components}.tsx`、`styles/global.css`、アプリ直下の `electron.vite.config.ts`。共通部品とStage表示ボタンを統合。 |
| B | `main/characters/`、`main/stage/` の `selection/`、`framing/`、`stage-character.ts`、`stage-model.ts`、`main/runtime-export-loader/` と `main/variant-controller/` のIPC、`preload/character-bridge*`、`control/selection/`。 |
| C | `main/role-composition/input-subsystem.ts`、`main/` 配下の `controllers/tracking/`、`models/two-d/mapping/`、`stage-motion/`、`stage/three-d/`、dynamics-tuning・physiologyのハンドラー、`preload/input-bridge-*`。Cの `preload/input-preferences-bridge.ts` の `createInputPreferencesBridge()` と同 `-contract.ts` の `InputPreferencesApi` をAが `runtimePlayer.inputPreferences` に接続。Aが入力構成直後に一度だけ `void inputSubsystem.startAutoReceive?.()` を呼ぶ。 |
| D | `main/stage/{stage-channel,stage-output}.ts`、`main/controllers/autonomous/` の `channel-bridge-handlers.ts` と `control-channel/`、`main/outputs/`、`preload/channel-bridge-*`。Stage表示・PNG撮影・出力・Browser Sourceの権限と通知。自動待受は `stage-channel.ts` 内で一度だけ開始。Aが共通preloadで `channel.setAutoOpen(enabled)` を `invoke(channelBridgeChannels.setAutoOpen, enabled)` に接続。 |
| E | 隔離環境での独立テスト、画像比較、回帰・性能、配布・復旧。共有ファイルの変更はAへ集約する。 |

**Channelの終了**　Wave 1でAが `main/stage/runtime-player-stage.ts` の `disposeOutputs` 内で `await channel?.dispose()` を実行し、既存の `dispose` にも `void channel?.dispose()` を残す。Dは `stage-channel.ts` で `signal` による中断を扱い、複数回の `dispose()` が同じ終了処理の `Promise<void>` を返すようにする。

**Wave 1の試験条件**　自動開始の組込みに先立ち、Aが `main/runtime-player-main.test.ts` の起動テストを更新する。現行のChannelテスト用サーバーで置き換えているのは終了処理のみ。`RuntimePlayerControlChannelServer.open` と `IFacialMocapUdpReceiver.start` もモックにし、実ソケットを開かずに役割別の起動回数、設定OFF、失敗、手動停止後の再表示を検証する。

**Wave 2・3の部品案**　`control/` の各 `index.ts` から次の部品を名前付きで公開。Aの `./player-ui` が共通型 `PlayerSurfaceProps` を提供し、`capabilities`、`selection`、`notify(message, tone)`、`showStage()` を各部品に渡す。Bの `./selection` が提供する `useCharacterSelection()` をAが各窓の親で一度呼ぶ。`selection` は初回 `null`、取得後は `{ list: CharacterList | null, status: CharacterSelectionStatus }`。各領域の操作と購読は担当側、共通通知の表示はAが扱う。

| import先 | Wave 2の小窓・ナビ | Wave 3の設定本文 |
|---|---|---|
| B `./selection` | `CharacterPicker`、`CharacterIdentity` | `CharacterPage` |
| C `./motion` | `TrackingStrip` | `TrackingPage`、`MotionPage` |
| D `./integration` | `ChannelStrip`、`OutputSummary` | `FramingPage`、`OutputsPage`、`DiagnosticsPage` |
