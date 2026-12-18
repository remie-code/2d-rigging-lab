# Wave 2 E　Browser Source と Spout2 の独立運用

ループ 2 / 5。**Wave 2 E 合格。** 初回の指摘 1 件は D・E の修正と追加試験で解消した。[計画](../../orchestration/player-stage-phase2-plan.md)、[合意事項](../../../architecture/stage-phase2-decisions.md)、[Wave 1 A の接続境界](w1-a.md)、[Wave 0 E の計測と提案](w0-e.md)と、未追跡ファイルを含む変更を照合した。Stage 本体との接続と同梱は Wave 3 A、連続性・負荷の判定は統合後に残る。

## 設計適合とテスト適合

1. [出力管理](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts)と[設定](../../../../../apps/runtime-player/src/main/outputs/output-settings.ts)はスロット別に `outputs/browser.json` と `outputs/spout2.json` を使う。初回は Browser ON、Spout2 OFF。4 通りで再作成後の購読数と稼働状態、別スロットの初期値、終了時に OFF を保存しないことを検証した。読込失敗時は当該経路を停止し、他方の保存が破損ファイルを上書きしない。保存失敗は稼働状態と分けて通知し、再起動を伴わず保存を再試行できる。
2. 経路ごとに要求番号を更新し、遅れた設定読込、開始、旧エラーを無効化する。OFF は購読を先に解除し、停止待ちを他方へ広げない。終了時は順序を保った保存と停止を待つ。開始中の停止・再開、終了後の読込完了、送信先の同期例外、停止失敗後の再試行を試験した。Stage の 7 操作と再購読時のモデル・選択・揺れ・構図・ライブ値、空状態を照合した。
3. [Browser 側](../../../../../apps/runtime-player/src/main/outputs/browser-source-output.ts)は ON で従来のポートと認証情報を取得する。ファイルの読取障害でトークンを再発行しない。初回作成中の停止は書込完了を待ち、遅れた応答で待受を再開しない。ループバック試験で競合時の一時ポートと再開時の元 URL、未認証の 401、接続時のモデルと最新値、プレビュー休止と復帰を確認。OFF で接続数と保持内容をクリアし、未完の HTTP、アイドル TCP、WebSocket を閉じ、同じポートを再使用できた。
4. [Control 専用 IPC](../../../../../apps/runtime-player/src/main/outputs/output-bridge-handlers.ts)は生存する Control のメインフレーム、経路名、真偽値を照合し、解除時に購読とハンドラーを外す。[操作部品](../../../../../apps/runtime-player/src/control/outputs/output-panel.tsx)は古い応答を revision で除外する。専用試験で権限、入力検査、出力別操作表示、再試行、代替 URL と固定送信名を確認した。実画面の操作は未接続。
5. [Spout2](../../../../../apps/runtime-player/src/main/outputs/spout2/spout2-output.ts)は ON 時だけ専用描画窓とヘルパーを作る。非表示、オフスクリーン、sandbox・contextIsolation 有効、Node 無効。新規窓とページ遷移を拒否し、専用 WebContents のメインフレームだけから受け取る。Browser の接続数・プレビューの表示状態を参照しない。初回の購読を一括再送し、モデル読込・解除で世代を変える。画素数と世代を検査し、直列書込の直前にも世代を確認する。既にパイプへ流した画像を取り消す保証はない。
6. [描画側](../../../../../apps/runtime-player/src/outputs/spout2/spout2-renderer.ts)は 1080 × 1920 の RGBA8 を描画完了時に取得する。画像 IPC が 2 件に達すれば読戻しを省き、応答後に最後の静止画やクリアも描き直す。初回静止画、差分と揺れ、旧世代の待ち画像、WebGL 異常、送信名変更、起動・パイプの時間切れ、終了処理を試験した。終了は EOF 後 1 秒で強制終了を試み、2.5 秒で待機を打ち切る。期限後に close が届いて停止を再試行し、同名で再開する最終修正も単体試験で確認した。

## 初回の独立試験と検算

レビューでは実機を起動せず、CPU・隔離単体試験と保存済みログの照合を行った。GPU、OBS、実配信、UDP、本人の設定には触れていない。`apps/runtime-player` から次を実行し、型検査成功、Vitest 18 ファイル 134 / 134 件成功。実装側の 98 件と 46 件で重複する境界試験 10 件を一度だけ含む。

```powershell
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=2 --minWorkers=1 src/main/outputs/ src/main/broadcast-source/ src/control/outputs/ src/main/stage/stage-output.test.ts src/runtime-player-boundary.test.ts src/outputs/spout2/ src/runtimes/two-d/renderer/static-stage-canvas-renderer.frame-pacing.test.ts
```

リポジトリ直下の `node --test experiments/player-2d-spout/*.test.mjs` は 12 / 12 件成功。[実機の手順](../../../../../apps/runtime-player/native/spout2/README.md)は実装担当が実行した。以下のファイルは `experiments/player-2d-spout/out/` 内の Git 管理外。検算では実験の集計関数を使わず、PowerShell から `node -` に検算処理を渡した。

- `product-smoke-lGnfk9/report.json` と `product-3NbO4Y/build.json` を照合した。隔離ヘルパー、probe、watch の SHA-256 は現物と一致。専用登録表とアクティブ選択の文字列だけがあり、通常版では逆。隔離用 SDK の複製は登録先 2 名だけを置き換えた原本に一致し、両版のライセンスも SDK 原本と一致した。通常版はビルドのみ。
- [ヘルパー試験](../../../../../experiments/player-2d-spout/product-smoke.mjs)は同一観測プロセス PID 48180 の接続番号 1～4。送信 PID 18232、27572、42104、8172 で通常 EOF、強制終了、途中 EOF、再開と進み、同名の各 9 × 4 全 36 画素と両端のマーカーを独立に再計算した。異常入力の空・短縮・不正寸法と既存送信名の拒否を記録で確認した。
- [製品経路の実験](../../../../../experiments/player-2d-spout/product-run.mjs)は Vite 6.4.2、Electron 42.4.1、RTX 4070 SUPER / D3D11、r2242。記録した main・基準 preload・製品 preload の SHA-256 が生成物と一致した。初回と再開の受信名は同じで DXGI 28。いずれも frame 0 の静止画。期限後の遅延 close 対応より前の実機ログである。
- `reference.rgba` は Wave 0 の `probe-wOgBUF/stage.rgba` と同一。基準と受信 3 枚（製品経路の first・restart、単体の model）は各 8,294,400 バイト。2,073,600 画素のうち透明 1,614,381、半透明 19,740、髪の固定領域内の半透明 869。基準の乗算済み RGB を α で割り戻して四捨五入し、α 0 では RGB 0 とした。受信画素のストレート RGBA、黒・白に合成し直した RGB は全 3 枚で差 0。合成は CPU 上での計算。
- `product-Hn5goE` は product-main.cjs のみ、`product-T8ee9F` はビルド記録までで受信証拠がないため除外した。実装担当の説明では順に Vite SSR 成果物名の相違、サンドボックス内での Electron 起動失敗。

## Wave 3 A への接続手順

パスの起点は [apps/runtime-player/src](../../../../../apps/runtime-player/src/)。スロット解決済みの [Stage 組立](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)で行う。

1. 既存の常時起動と先行する資格情報取得を外し、`main/outputs/browser-source-output` の `createBrowserSourceOutput(new RuntimePlayerBrowserSourceConfigStore({ userDataPath, createPreferredPort: createPreferredPortFactory(preferredPort) }))` を `browser` とする。`userDataPath` は `launch.slotUserDataPath`。[createStageOutput](../../../../../apps/runtime-player/src/main/stage/stage-output.ts) の `browserSourceServer` 型を `RuntimePlayerBrowserSourceStatusProvider` に絞り、`browser` を渡す。`sinks` の初期値を空にして常時購読を外す。既存の状態購読とプレビュー休止ポリシーは維持する。
2. `main/outputs/spout2/spout2-output` の `createSpout2Output({ slotName: launch.slotName, preloadPath, helperPath })` には両方とも絶対パスを渡す。`main/outputs/output-manager` の `createOutputManager({ slotUserDataPath: userDataPath, browser, spout2, connectOutput: stageOutput.connectOutput })` で `manager` を作る。`main/outputs/output-bridge-handlers` の `registerOutputBridgeHandlers({ controlWindow: windows.controlWindow, manager })` の戻り値を保持する。
3. 終了処理を登録してから `void manager.restore()` で非同期に復元する。Control 終了・初期化失敗時は `registration.dispose()` と `manager.dispose()` を開始し、before-quit の保存待ちに `await manager.dispose()` を含める。スロットの解放より先に完了させる。旧 Browser 単独の停止処理を外す。
4. `preload/output-bridge` の `createOutputBridge()` を `RuntimePlayerOutputApi` として Control 専用ブリッジに統合する。`control/outputs/output-panel` の `<OutputPanel api={outputApi} browserStatus={browserStatus} />` を既存詳細画面と併設し、既存の Browser 状態を渡す。
5. `src/preload/spout2-preload.ts` は他の preload とチャンクを共有しない単独 CJS。renderer 環境で `global` を `globalThis` に定義し、Core を取り込み、外部依存は `electron` のみとする。開発時は `apps/runtime-player/native/spout2/out/production/` を使う。配布時は同ディレクトリの `spout2-sender.exe` と `Spout2-LICENSE.txt` を extraResources で asar 外の `resources/spout2/` に置き、`process.resourcesPath` から解決する。隔離用 `out/isolated/spout2-sender-isolated.exe` を混ぜない。

## 裁量判断と残課題

- 初期値、個別ファイルの保存、固定名 `RiggingLab-Stage-<slotName>`、専用描画窓、同期送信、ストレート α は Wave 0 提案と整合する。SDK の登録時に直前のアクティブ選択を条件付きで復元する。登録と復元の間に他アプリと競合し得るため受信名を明示する。通常版登録表への影響、実 OBS 表示、同名切替時の無表示時間、両 Stage 同時・Browser 併用時の性能は未検証。

## 独立再レビュー（ループ 2）

**合格。** 初回のコード照合では、[共通描画器](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts)が requestAnimationFrame 内の評価・描画例外を捕捉して画面を消去し、専用 preload に例外が届かず Spout2 が稼働中表示のまま透明画像を送る可能性があった。

- D は復旧描画の前に任意の `onScheduledRenderError` を同期で呼ぶ。[描画器の回帰試験](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.frame-pacing.test.ts)で通知と消去の順序、通知内で破棄した場合の描画抑止、通知先がない場合と通知先が例外を投げる場合の復旧を確認した。
- E は通知時に同期で停止フラグを立ててから [専用 preload](../../../../../apps/runtime-player/src/preload/spout2-preload.ts) へ一度だけ失敗を伝える。[専用描画の試験](../../../../../apps/runtime-player/src/outputs/spout2/spout2-renderer.test.ts)で消去画像の読戻し・送信、後続モデル処理、保留した再描画の再開を抑止した。[main の試験](../../../../../apps/runtime-player/src/main/outputs/spout2/spout2-output.test.ts)では失敗 IPC 後の追加書込がなく、購読・窓・パイプの終了を確認した。他方を止めずに再試行する処理は[出力管理の試験](../../../../../apps/runtime-player/src/main/outputs/output-manager.test.ts)で確認した。
- 初回と同じ型検査と Vitest コマンドを独立再実行し、型検査成功、18 ファイル **141 / 141 件成功**。実装担当が再確認した 4 ファイル 53 件（Spout2 19、共通描画器 24、境界 10）を含む。例外経路は境界ごとの単体試験と配線の照合で確認した。保存済みの実機ログは今回の例外対応より前のもので、GPU の再実行は行っていない。Wave 2 E に未解消の修正要求はない。
