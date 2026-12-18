# Wave 3 A　設定窓と共通操作の独立レビュー

**判定は合格。** [計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[画面案8枚](../../../screens/player-stage-phase5/_map.md)・[UI基準](../../../screens/player-stage-phase5/ui-basis.md)・[移行表](../../../screens/player-stage-phase5/migration.md)・[W2](w2-a.md)に照合した。コード参照は `apps/runtime-player/src/` 基準。

## 判定の根拠

- `settings/settings-window.tsx` は本人6面、相方5面。相方ではトラッキングをナビとページ間リンクの双方で除く。人物管理、登録・書出し、差分はキャラクターへ、校正はトラッキングへ、個別割当・追従・揺れもの・相方の仕草は動きの調整へ接続。構図、配信枠、PNG、出力、相方のChannel、診断へ到達できる。Stageのプレビューは追加していない。旧Control本体、シェル、Overview、旧人物パネルと未使用の表示部品への参照なし。
- `control/player-root.tsx` は能力照会の失敗・不整合で役割別の操作を出さず、再試行と破棄後の遅延応答を区別する。選択の購読は窓ごとに一つ。設定の本文が描画に失敗してもナビを残し、当該ページだけ再試行できる。設定変更や復元をページ間の移動で再実行しない。配信枠の未適用値は設定窓が開いている間だけ保持する。
- `main/runtime-player-main.test.ts` などで、小窓からの設定変更・書出し選択・描画データ取得・診断取得・接続先指定・窓保存再試行を拒否し、副作用が生じないことを確認。接続先を指定しない開始と停止、姿切替、正面合わせ、Stage表示は共用。preloadの `retryWindowSave`、読込失敗の区別、計測値消失時の `null` 通知も確認した。

## 再現・修正・再確認の3回

1. **初回。** 旧設定から移す際に別画面での3D入力遅延とStageの警告、共有名簿登録失敗の説明、切替先と表示中の区別が失われ得た。`settings/settings-warnings.tsx` で復旧先を示し、回復時に解除する。途中の独立試験は17本109/110。通知後の追加照会にも古い状態を返すモックで3D入力遅延が消えた。初回取得だけを最後に解決し、追加照会は最新状態を返す試験に直して合格。
2. **表示と操作。** Eの `apps/runtime-player/local/Phase5/screens/renderer-t3lQuu/` の初回画像で選択中の色、配信枠の適用ボタン、相方のOBS詳細の見切れを確認。両役の診断が空白だった原因はEの模擬データの不足。補完・修正後の `renderer-8bi31f/` の本人1〜6、相方7〜11を独立比較し、診断、選択色、配信枠・OBSの下端、URLのマスク、役割別の配置を確認した。スイッチの押下域は高さ34px。動きのタブは待機から編集への再描画でフォーカスが消えるため、親に固定した。Eの `build-lvZ3Yz` で各読込後の右3回、左、Home、End、Homeは両役計14/14でフォーカス維持。
3. **最終統合。** `control/control-window-components.tsx` は見出し・保存状態とスクロール本文を分け、未適用、保存中、保存済み、読込失敗、未反映、未保存を区別。通知・保存欄でURLと認証情報を伏せる。構図と動きの両面から窓設定を再試行できる。読めない文書を上書きせず、再読込後は変更した箇所だけを引き継ぐモック試験に合格。未登録のまま表示できた2Dの構図と撮影、切替失敗時の対象別表示も確認した。

## 独立試験と残件

`apps/runtime-player` で共通19本132/132、追加の連携6本91/91、**計25本223件合格**。型検査は終了コード0。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts src/main/runtime-player-main.test.ts src/main/window-management src/main/live-parameter-bridge-handlers.test.ts src/preload/runtime-player-bridge. src/runtime-player-boundary.test.ts src/control/control-window-shell.test.ts src/control/control-window-surfaces.test.ts src/control/control-window-degraded.test.ts src/preload/input-profile-three-d.test.ts src/settings src/control/control-window-app.stage.test.ts src/preload/stage-view-bridge-channels.test.ts
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts src/main/stage-view-bridge-handlers.test.ts src/main/window-state/window-state-controller.test.ts src/control/integration/settings-pages.test.ts src/control/motion/motion-page.test.ts src/control/selection/character-page.test.ts src/control/selection/character-picker.test.ts
..\..\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

共通部品と各担当の接続を判定対象とした。画面はEの隔離画像を使用し、連続入力結果はEの報告による。レビュー担当は実プロファイル、実ソケット、CUA、実Electron起動を使用していない。W3 Aの未解消差分なし。各機能の全操作・保存値の網羅確認はB〜Eの記録と併読し、表示倍率別の最終比較と録測・実出力の回帰はW4で行う。
