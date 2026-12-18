# Wave 1 E　画面比較の独立レビュー

**比較準備は2回目で合格。** [W0の条件](w0-e.md)、[移行表](../../../screens/player-stage-phase5/migration.md)、[UI基準](../../../screens/player-stage-phase5/ui-basis.md)と[試験手順](../../../../../experiments/player-stage-phase5/screens/README.md)を照合した。今回の画像は検出試験用の合成画面。製品UIの評価はW2以降に行う。

## 検出漏れと修正

初回の合成試験は通ったが、本人の正面合わせとStage表示を同一矩形 `[220,212,200,44]` に置くと規定差なしになった。また、設定窓も小窓のHTMLを読み、模擬した窓情報だけで識別していた。[製品の入口](../../../../../apps/runtime-player/electron.vite.config.ts)と照合して報告した。

修正後の[比較処理](../../../../../experiments/player-stage-phase5/screens/compare.mjs)に同じ矩形を渡し、下端領域からの逸脱と操作同士の重なりをともに検出。設定のナビ・本文からの逸脱、見出し2pxも負例で検出した。[撮影処理](../../../../../experiments/player-stage-phase5/screens/capture.mjs)は窓別のHTMLを開き、試験側も対象の入口だけを渡してパスを照合する。

## 再現と独立検算

リポジトリ直下で `node --test experiments/player-stage-phase5/screens/screens.test.mjs` を再実行し、終了コード0。追跡外の `apps/runtime-player/local/Phase5/screens/` で独立試行 `synthetic-yYrC1F` と実装担当の `synthetic-BSKqks` の測定結果12件が一致した。

- [8枚の原画](../../../screens/player-stage-phase5/_map.md)のSHA-256、左右を分けた小窓と設定7案の切出範囲、各測定領域と位置・寸法の相対差を再計算した。PNGを別のデコーダーで読み、案と候補の計108地点で9×9画素のRGB別中央値が一致した。
- 標準9窓、本人125%（550×415画素）、縮小設定150%（1230×840画素）は規定差なし。故障を注入した設定では重なり、欠け、全体スクロール、位置・色など17件を検出した。0.5 DIPの許容幅と測定点は試験上の裁量。原画との差は観察値で、文字の読みやすさや優先順位は対照表でも確認する。

## 隔離と残る確認

試行ごとに新しいオフラインのブラウザーコンテキストを使い、GPU・WebGLとService Workerを無効化。模擬APIとメモリ上の指定資産だけを使う。通常版・実データ・実接続・Unityは使っていない。

W2で製品の両HTMLと必要な資産、画面ごとのセレクターと模擬状態を接続する。実際のWindows表示倍率、窓の寿命・最小化、二人同時の描画、録測、OBS・Cockpitとの接続、性能、通常環境への反映は未検証。
