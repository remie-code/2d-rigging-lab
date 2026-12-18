# Wave 1 A　共通IPCと設定窓の独立レビュー

**判定は合格。2回目の確認で指摘した差分を解消。** [計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[実装基準](../../../screens/player-stage-phase5/ui-basis.md)・[Wave 0の試験条件](w0-a.md)に照合した。コード参照は `apps/runtime-player/src/` 基準。

## 設計・テスト適合

- `main/window-management/{control-ipc,settings-window}.ts` が同じ起動枠の生存窓と現在のメインフレームを検査。小窓、設定、両窓の許可範囲を分け、未登録窓・古い窓・子フレーム・送信元欠落を拒否。通知は対象別に送れる。設定を開けるのは小窓だけで、最小化・閉じるは呼出元のみに作用する。
- `runtime-player-windows.ts` は新しい窓、画面遷移、リダイレクトを制限。`renderer-entry-url.ts` とアプリ直下の `electron.vite.config.ts` は設定専用の `settings/index.html` を指定し、旧Controlの起動時復元を重複させない。起動枠ごとに設定窓を一つだけ開き、再表示で復元し、終了後にロードが完了しても表示しない。
- `main/stage/{stage-windows,runtime-player-stage}.ts` は同じ入力構成から機能の有無を返し、本人の自動受信を一度だけ呼ぶ。相方の待受はDの開始処理に委ね、終了時はChannelと出力の解放を待ってから起動枠を解放する。初期ON、保存したOFF、失敗・再試行、手動停止後の窓再表示、設定窓だけの終了を両役のモックで検証。
- `preload/runtime-player-bridge{,-contract}.ts` と `window-bridge-channels.ts` は対象窓IDを受け取らず、入力設定とChannel起動設定を接続。入力設定で設定窓からの変更、両窓への同一版の通知、再生成した窓での再取得を確認。`main/{placeholder,live-parameter}-bridge-handlers.ts` の操作窓と現行Stageの権限を区別し、`runtime-player-boundary.test.ts` に設定窓も含めた。

## 修正と再現

1. 設定ロードを失敗させ、旧窓の `closed` を遅らせて即時再試行すると、失敗済みの読み込みが再利用され得た。失敗時に当該窓だけ登録と参照を解除する修正を確認。旧窓の遅延終了後も新しい窓を使える試験に合格。
2. 途中の独立試験は7ファイル58/60。プレビュー再表示後の試験終了で使用中ファイルが残り、連続したモデル切替では先の読込が確定した。Aが試験後に終了処理を待ち、Bが `main/runtime-export-loader/runtime-export-load-workflow.ts` で使用権の取得を待つ前に新しい要求を有効化。先の結果を `superseded` とする期待を保って再試験に合格。

## 検証証跡・裁量・残件

DのChannel初回生成を開放処理まで遅らせた変更後、Gnomeの13ファイル80件合格・型検査成功を独立に再現した。作業場所は `apps/runtime-player`。レビュー環境ではpnpmの初期化でシンボリックリンク作成に失敗したため、導入済みの実行ファイルを使用。Vitestは**13ファイル80/80合格**、型検査は終了コード0。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts src/main/runtime-player-main.test.ts src/main/window-management src/main/live-parameter-bridge-handlers.test.ts src/preload/runtime-player-bridge. src/runtime-player-boundary.test.ts
..\..\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

設定窓は既存の操作用preloadを共有し、mainで各操作の権限を判定する。設定本文はWave 2以降の差し替えを前提とする仮表示。Wave 1 Aの未解消差分なし。実ウィンドウ、実ソケット、通常環境は未検証。Wave 2では小窓向け取得・操作応答・通知からの認証付きURL除外、画面の初期同期と遅延応答の破棄、最小化中の継続を検証し、Wave 3で旧設定操作の権限を絞る。
