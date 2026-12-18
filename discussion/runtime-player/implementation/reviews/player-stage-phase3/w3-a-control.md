# Wave 3 A　Controlと隔離配布の独立レビュー

**判定　修正後合格。** Wave 3のControlと隔離配布に修正必須事項は残っていない。起点は `121fa4cd`。[決定事項](../../../architecture/stage-phase3-decisions.md)、[計画](../../orchestration/player-stage-phase3-plan.md)、[通信と表示の契約](w0-a.md)、[登録](w1-a.md)、[配信枠](w1-f.md)、[前段の実機試験](w2-a.md)に照らして確認した。独立レビューはCPU試験と保存されたファイル、実画面と記録の照合に限定した。実機の起動・操作は実機担当による。

## 操作と失敗時の表示

- [登録と選択](../../../../../apps/runtime-player/src/control/selection/character-selection-panel.tsx)では、人物の新規作成と既存人物への追加ができる。2Dは従来のフォルダー、3Dは `model.stage3d.json` を選ぶ。[登録要求](../../../../../apps/runtime-player/src/control/selection/character-selection-store.ts)にファイルパスを持たせず、[main](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.ts)側で選択する。[Controlへの応答](../../../../../apps/runtime-player/src/preload/character-bridge-contract.ts)は一覧のID・名前・種別とStageの状態に限定している。
- 登録後は明示的に **Show on Stage** を押す。一覧の候補と、要求・表示中・最後に保存したモデルを分けて表示する。3D非対応の自律側では登録でき、再生先としてTracking Hostを案内する。2Dは引き続き選択できる。失敗時は一覧の再読込、設定保存の再試行、選択の再試行を区別する。
- [Control](../../../../../apps/runtime-player/src/control/control-window-app.tsx)は選択通知を全ページで購読する。読込中は選択の重複と旧モデル用の操作を抑止する。3Dの表示中はOverview・Live Controller・Input・Stageの4ページに限定し、[Stage](../../../../../apps/runtime-player/src/control/stage-page.tsx)には構図のリセット、中央寄せ、プレビューとBrowserの状態を残す。2Dのバリアント、PNG撮影、割当、Stage Motion、Channelは表示しない。ヘッダーから2D Exportを開ける。3Dの校正内容はE、送信と透過の詳細はFの判定範囲。

## 配布物の確認方法

[配布設定](../../../../../apps/runtime-player/package.json)は2D送信ヘルパーとUnity一式をそれぞれ `resources/spout2` と `resources/stage3d` に置く。[配布前検査](../../../../../apps/runtime-player/scripts/check-stage3d-resources.mjs)はUnityの主要ファイル、製品名、起動入口、ツリー内のモデル混入、[送信ヘルパーとプラグイン](../../../../../apps/runtime-player/scripts/check-spout2-resources.mjs)の名簿キー、通知文の正規化後のSHA-256、ヘルパーのinspect対応を調べる。検査は主要ファイルと識別文字列を使うため、全ファイルの破損や古いビルドを網羅的に検出するものではない。

[隔離版の作成](../../../../../experiments/player-stage-phase3/stage/build-isolated.mjs)は専用ディレクトリ内に出力し、通常版用のコピー元とフックを隔離版のものに差し替える。レビューでは保存済みの `experiments/player-stage-phase3/stage/local/player-*/manifest.json` と、その下の `win-unpacked` を照合する。exe・asar、asarから抽出した全バンドルと `out`、Unityとヘルパーの相対パス一覧・内容にSHA-256を使い、余分なファイルがないことも確認する。隔離設定で両検査関数を再実行する。

通常配布はWave 5で再確認する。レビュー開始時の通常版Unityは単体検査に通ったが、既存の通常版ヘルパーにはinspect機能がなく、通常版の配布前検査で拒否された。通常配布前には両方の最新版を通常版用の手順で構築し直し、フックと実際の配布結果を確認する。

## 指摘と再検査

1. 2Dの手動Openで登録に失敗しても描画できる場合、表示中IDだけを見ると空表示になる。種別が2DでIDがない場合を **Unregistered 2D export** とする変更と、保存済み3Dを区別する[試験](../../../../../apps/runtime-player/src/control/selection/character-selection-panel.test.ts)を確認した。
2. 入力遅延の通知 `inputWarning` が中間版のIPC応答から抜けていた。応答と通知の両方に含め、[模擬IPCからControlまでの試験](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.test.ts)で選択失敗と区別し、入力復帰後に警告だけが消えることを確認した。
3. 表示中のボタンがフォーカス移動を案内していた。[Unityの窓](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageWindow.cs)ではフォーカスを移さず表示するため、[プレビューの操作](../../../../../apps/runtime-player/src/control/three-d-preview-panel.tsx)を表示中は **3D Preview Visible** で無効、非表示時は **Show 3D Preview** で有効に統一したことを確認した。
4. 初回の3D欠損試験 `w3-0hOod8` の2D初回・復帰の画像は、選択済みでも描画欄が **Stage empty** だった。[実機手順](../../../../../experiments/player-stage-phase3/stage/w3.mjs)が2Dの描画結果 `ready` または `warning` を待ち、記録してから撮影するよう変わった。旧画像は描画完了の判定から除外した。

## 独立再実行

Windows、Node v24.19.0、Vitest 3.1.4。`apps/runtime-player` から次を実行し、修正後の **10ファイル81件すべて合格**。内訳はControl 47件、preload 9件、模擬IPC 12件、配布前検査13件。pnpmの起動時にツール管理用リンクの作成が拒否されたため、インストール済みのVitestを直接実行した。配布試験は仮ファイルと模擬のSDK通知を使う。実ファイルの照合は別に行った。

~~~powershell
$tests = @(
  'src/main/stage/three-d/packaging.test.ts'
  'src/control/selection/character-selection-panel.test.ts'
  'src/control/control-window-app.stage.test.ts'
  'src/control/control-window-degraded.test.ts'
  'src/control/control-window-shell.test.ts'
  'src/control/stage-page.stage-motion.test.ts'
  'src/preload/character-bridge.test.ts'
  'src/preload/runtime-player-stage-bridge.test.ts'
  'src/main/stage/selection/character-bridge-handlers.test.ts'
  'src/preload/runtime-player-bridge.stage-view.test.ts'
)
node ../../node_modules/vitest/vitest.mjs run --no-cache @tests
~~~

## 最終隔離版と実画面

`player-ndlaks` はElectron 42.4.1、electron-builder 26.15.3。asar内の14ファイルが `out` の全バンドルと一致し、別に起動用package.jsonを確認した。Unity 130件と送信側2件は隔離ビルド元、台帳、展開先で全件一致。送信exeはファイル名だけ通常の起動名に合わせている。モデルの混入はなく、両検査関数も合格。`control-BG78eDi8.js` に修正後の表示文と `inputWarning`、mainに同じ通知項目を確認した。

| 対象 | SHA-256 |
|---|---|
| Runtime Player.exe | `4020a270c1ad64ea495e545e03b4199cb7761e581257c83fb5b5b65edc2839c3` |
| app.asar | `f513dda3859a8c0f9d12a84779a69121be7939957713db97260b4f8472b7aa9c` |
| main.js | `90ab9a3cabf702c6f407f89a9e69a42b4b2ceb248640e743c2425c01ec68f846` |

以下は `experiments/player-stage-phase3/stage/local/<実行名>/events.jsonl` と同じディレクトリのControl画像。3組とも上記3つのハッシュ、終了、completeを確認した。登録時のOS選択ダイアログは試験側で代替し、ファイルまたはフォルダーの指定を検査している。実画面の目視範囲はOverviewとInputの計10枚。StageとLive Controllerの分岐はコードとCPU試験で確認した。

| 実行名 | 目視・記録の照合 |
|---|---|
| `w3-mg24Rc` 32.596秒 | `three-only`、`tracking`、`hidden`、`both-two`、`both-three`、`restored`。3Dでは4ページのみ。ドラッグ・ホイール、×による非表示、Spout2とBrowserの説明が読める。隠すとShowが有効になり、同じPID 18504で再表示。UDP 58638で正面合わせを1回で保存し、切断後と再起動後も校正済み。同じ人物の2Dへ切り替えると割当などが復帰。別ハッシュの再出力を同じ登録IDで再選択し、再起動後も倍率1.1、移動量 (122.880005, 66.24) が保存ファイルと一致。2Dは倍率1、移動量 (0, 0) |
| `w3-wbTwMA` 13.462秒 | `two-only`、`missing`、`recovered-two`。3D抜きのコピーで2Dを描画。3D選択失敗時は要求3D、表示なし、保存済み2Dが別々に読める。Stage3D.exeの起動失敗、インストールの確認、Retry Selectionを表示。2Dを明示的に再選択すると描画・保存とも復帰し、エラー表示も消えた |
| `w3-xcDDtY` 37.123秒 | `outputs-stopped`。2Dへ戻った後、出力2系統がともにStoppedとなり、各開始操作が復帰。状態記録とも一致 |

**残る注意点。** 2Dの描画完了はどの組も診断付き。対象モデルのパッケージハッシュがなくIDとrevision 2242で照合した旨と、左右のまつげの補間座標を範囲内に収めた旨が出ている。入力切断後はidle・No inputに変わる一方、[既存の入力表示](../../../../../apps/runtime-player/src/control/control-window-formatters.ts)は最後の受信時点の数値を残し、`hidden` から `both-three` まで59.9 fps、12 ms agoのままだった。切断時は過去値と分かる表示を推奨する。今回の表示値を描画速度や受信継続の証拠に使わない。
