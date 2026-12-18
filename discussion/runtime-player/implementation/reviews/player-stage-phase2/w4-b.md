# Wave 4 B　比較図と実装の対応

[比較図を開く](../../../architecture/player-comparison/index.html)・[ファイル案内](../../../architecture/player-comparison/_map.md)・[計画](../../orchestration/player-stage-phase2-plan.md)。対象は比較図とその案内。製品コードや過去の設計資料は変更していない。

**実ブラウザでの補完**　GPU 計測終了後に Chrome 159.0.8154.58 を一時プロファイルで起動し、ローカルの HTML を直接開いた。Playwright 1.60.0 の headless モードで `--disable-gpu` を指定し、外部通信を止めた。36 通りの比較、操作例の延べ 222 ステップ、27 責務の詳細、213 回のクリックを確認した。実装リンク 51 件と資料 9 件の参照先を照合し、Stage・Spout2・合意事項の 3 件で実際のクリックによる遷移要求まで確認した。OS の関連付けでファイルが開くことまでは判定していない。

幅 1440・1024・768・375 ピクセルの計 92 回のレイアウト検査で横溢れや重なりの検出は 0 件。1440 と 375 は各 6 枚を目視でも確認した。実行時のコマンドは `node discussion/runtime-player/architecture/player-comparison/.wave4-browser-check.mjs --run --shots`。検査用スクリプト、ログと画像は判定後に Git 管理外の `tmp/wave4-player-comparison-lbxa0n/` へ退避した。再実行時はスクリプトを比較図と同じ場所に戻す。

## 比較の基準

- **変更前** は Git の `b6f93390`。当時のパスを示し、移動前のソースを今の作業ツリーに探しに行かないようにした。
- **Phase 2** は [統合後の Stage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) から実際に辿れるファイルを示す。Editor で書き出したモデルは Control から登録する。Stage は出力の復元を始め、前回選んだモデルを読み込む。モデルの検証は [従来の読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts) が担う。
- **Phase 3** は 3D を加える構想。独立試作の結果を製品への接続実績として数えない。

当初の比較図は基点コミットの後に作成された。編集前に 7 ファイルを退避し、SHA-256 が一致することを確認した。構造レビューの担当者はこの旧版を参照した。旧版の `architecture.js` は `57ad99ddd144257ac59e2570ff1733a7d574054a622f1d147e4211cad7a332f0`、`flows.js` は `a662804c07db5bf9386195b9d9935b58eb757867b91681359d952f0f3e2f6644`。

## 実装担当の確認

[各責務の配置](../../../architecture/player-comparison/architecture.js) と [8 つの操作](../../../architecture/player-comparison/flows.js) に実装結果を反映した。[画面の制御](../../../architecture/player-comparison/app.js)、[スタイル](../../../architecture/player-comparison/style.css)、HTML と案内を更新し、[記号](../../../architecture/player-comparison/icons.js)は維持した。

- `node --check` で JavaScript 4 本の構文を確認した。`git ls-tree -r --name-only b6f93390` で変更前の 20 ファイルを照合した。
- `node -` の VM と模擬 DOM で、比較 3 組ごとに全体図・内部構成・8 つの操作・一覧・ツリーの 12 通り、計 36 通りを確認した。27 責務の詳細、検索、拡大、一覧とツリーの切替、実装 51 件と関連資料 9 件のリンク先も確認した。
- 当初の確認は GPU 計測と重なったため模擬 DOM までとし、計測後に冒頭の実ブラウザ確認を追加した。

## 独立レビュー第 1 回

**合格。** 比較図の 7 ファイルを[合意事項](../../../architecture/stage-phase2-decisions.md)、[統合記録](w3-a.md)、[出力記録](w3-e.md)、[旧案との照合結果](w4-structure.md)および実装と突き合わせた。修正要求はない。

- 起動はスロット確保、移行と選択の初期化、窓の作成、出力復元の開始、入力と Channel の準備、Control からのモデル復元の順。出力の復元完了は待たない。登録と表示の区別、交換時の旧書込先の解除、モデル別の構図、終了時の保存と出力停止を待ってからスロットを解放する順序も一致した。
- Browser は初期 ON、Spout2 は初期 OFF。Browser 接続中に休止するのはプレビューのライブ更新で、Spout2 の専用描画は独立する。図の既存 URL 維持は通常時の説明。[サーバー](../../../../../apps/runtime-player/src/main/broadcast-source/browser-source-server.ts)は優先ポートが使用中なら一時ポートを使う。競合解消後の再開で元の URL に戻る例は [Wave 3 E](w3-e.md) にある。
- リポジトリ直下で `node --check` を全 4 本に実行し成功。`node -` の独立した VM で HTML 順にスクリプトを読み込み、模擬 DOM のクリック処理を通して 4 視点の計 36 通り（3 組 × 全体図・内部図・8 操作・一覧・ツリー）、27 責務の詳細、拡大と復帰、関連ファイル名の検索、詳細から配置への移動を確認した。凡例の区分、旧依存の表示側、将来案の区別と各図の矢印生成も照合した。
- 変更前の 20 ファイルを `git ls-tree -r --name-only b6f93390` と `git show` で確認。変更前と構想の欄にソースリンクはなく、Phase 2 の一覧・ツリー・詳細から生成したリンクは実装 51 ファイルに解決した。「資料と前提」9 件、案内の Markdown 11 件もすべて存在した。

第 1 回は GPU 試験と並行のためブラウザを起動していない。画面幅ごとの配置、矢印の見え方、実際にファイルを開くときの OS やブラウザの挙動はこの時点の判定に含めない。

## 独立レビュー第 2 回

**合格。** Browser の追記を再確認した。優先ポートが使用中なら一時ポートを使い、競合解消後に Browser を再開すると元の URL に戻る。[Wave 3 E の試行 1](w3-e.md) と、サーバーの `EADDRINUSE` 分岐、[再開時の設定読込](../../../../../apps/runtime-player/src/main/outputs/browser-source-output.ts) に一致した。`architecture.js` と `flows.js` の `node --check` が成功し、模擬 DOM で詳細と「OBS へ出力」の両方に追記が表示されることを確認した。実機試験は再実行していない。

## 実ブラウザでの補完確認に対する独立レビュー

**合格。** Chrome 159.0.8154.58 をオフライン・ヘッドレス・`--disable-gpu` で使った検証のスクリプト、ログ、保存画像 12 枚を照合した。独立レビューではブラウザを再起動していない。

- 1440 px 幅は左右、375 px 幅は上下に「変更前」と「Phase 2」が並ぶ。両幅で全体図、内部図、「OBS へ出力」、一覧、ツリー、Control Channel の詳細を目視した。矢印の向きと凡例を読み取れ、ポート競合の説明や長い実装パスも枠内で折り返す。一覧・ツリー・詳細の画像は表示領域のみで、画面外の行は目視対象外。
- 操作数を検算し、36 比較、延べ 222 ステップ、213 クリック、27 責務の詳細がログと一致した。強調、拡大と復帰、検索、関連する責務や配置への移動も試験に含む。配置検査は 36 比較に 4 幅（1440・1024・768・375 px）各 14 通りを加えた 92 回。対象要素の横溢れや重なりなどの検出は 0 件。
- 旧パス 20 件は基点の Git ツリーで照合し、実装 51 件と資料 9 件はリンク先のファイルの存在を確認した。実際にクリックして遷移要求を確認したのは一覧の Stage、ツリーの Spout2、資料の合意事項の 3 件。各ファイルが閲覧画面で開くかダウンロードされるかは確認範囲外。
