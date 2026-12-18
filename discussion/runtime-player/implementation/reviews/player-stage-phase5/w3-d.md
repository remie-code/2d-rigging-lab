# Wave 3 D　構図・配信枠、外部連携、診断

**独立レビュー2回目で合格。** [合意](../../../architecture/stage-phase5-decisions.md)・[移行表](../../../screens/player-stage-phase5/migration.md)・[画面と権限](../../../screens/player-stage-phase5/ui-basis.md)・[Wave 0](w0-d.md)に照らし、構図・外部連携と診断を分担したGnome 2名の変更をReview-Sylphが再確認した。以下は `apps/runtime-player/src` 基準。

## 実装と修正

- `control/integration/{framing-page,outputs-page}.tsx`、`control/outputs/stage-frame-controls.tsx` に旧Stage・出力操作を移行。表示中の姿を基準に中央寄せと初期化を分離し、登録保存だけ失敗した2Dでも構図・PNGを操作できるようにした。配置、クリック透過、最前面、実タイトルのコピー、PNGと保存先は2Dの詳細へ。3Dはプレビューの再表示を提供する。設定内に重複プレビューはない。
- 片側余白と解像度は手動適用まで実出力と分ける。非定型値、破棄、読込・適用失敗時の再試行を維持。別ページへ移っても同じ設定窓の下書きを保持し、窓を閉じると破棄する。Spout2とBrowser Sourceの状態と操作、送信名とマスクしたURL、コピー、推奨寸法と一時ポート、相方の起動時・手動待受を外部連携に配置した。読込・反映と保存の失敗を区別し、出力変更のIPCが拒否された場合は指定した値を再送する。
- `main/outputs/{output-manager,output-bridge-handlers}.ts` と `main/window-state/window-state-controller.ts` は保存中の再表示や古い書込の完了で保存済みに戻らないようにした。窓設定が読めないときは上書きを抑止。手動再試行で同じパスから読み直し、利用中の変更分を重ねる。旧設定の移行保護中は先に選択設定を復旧する。窓配置は再オープン時に反映する。
- `main/stage-view-bridge-handlers.ts`、`main/stage-png-capture/stage-png-capture-bridge-handlers.ts`、出力IPCと関連preloadを更新。設定変更、窓タイトルコピー、PNG撮影・フォルダ、窓設定再試行は設定窓に限定した。小窓からStage表示・Channel開閉・出力再試行は継続できる。Stage閉鎖時に旧描画指標を失効させた。
- `control/integration/diagnostics-*`、`control/performance-diagnostics-*`、`control/input-diagnostics-panel.tsx` はStage・Browser・両方、10秒・30秒、途中停止・消去・コピー、処理時間・接続・モデル・結果詳細、相方の上書き残時間と直近履歴を提供。未選択・3Dでも通信情報と本人入力を確認できる。2D描画計測は姿の切替や離脱で終了。標本不足、カウンタ後退、受信先変更を実測ゼロと区別し、Browser停止中もモデル情報を取得する。

## 検証

Gnomeの個別Vitestは構図・連携14ファイル144件、診断3ファイル27件で**合計171件通過**。Review-Sylphがうち10ファイル117件を独立再実行して通過した。型検査 `node_modules/.bin/tsc.cmd --noEmit -p apps/runtime-player/tsconfig.json --pretty false` も通過。

`apps/runtime-player` で `../../node_modules/.bin/vitest.cmd run -c vitest.config.ts` に以下の `src` 配下のテストを指定した。

- `control/integration/{main-strips,settings-pages,diagnostics-page}.test.ts`、`control/outputs/stage-frame-controls.test.ts`、`control/performance-diagnostics-{page.lifecycle,report}.test.ts`
- `main/stage/{stage-channel,stage-output}.test.ts`、`main/controllers/autonomous/channel-bridge-handlers.test.ts`、`main/stage-view-bridge-handlers.test.ts`、`main/stage-png-capture/stage-png-capture-bridge-handlers.test.ts`、`main/outputs/{output-bridge-handlers,output-manager}.test.ts`、`main/broadcast-source/browser-source-bridge-handlers.test.ts`、`main/window-state/window-state-controller.test.ts`
- `preload/{stage-view-bridge-channels,runtime-player-bridge.stage-view}.test.ts`

Eの隔離描画で配信枠の適用ボタンと相方の外部連携詳細が見切れたため、余白を修正した。再撮影 `renderer-8bi31f` の本人・相方各3枚で標準1000×656の通常表示に欠けと重なりなし。820×560では構図29 DIP、相方の外部連携34 DIPの本文内スクロールを確認した。画像は架空のデータで詳細を閉じた未計測時の表示。実機接続、表示倍率ごとの確認、性能は今回の合格範囲に含めない。
