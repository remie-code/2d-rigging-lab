# 同じ配信枠でRemieの2Dと3Dを切り替える全体計画

[Phase 4の通常環境への移行](player-stage-phase4-plan.md)と[切替・再起動の検証](../reviews/player-stage-phase4/_map.md)を終え、本人が動作を確認した。次はPhase 5のUI整理と3Dの動きの左右ミラーリングを議論する。実配信の確認はその後に行う。

2026-12-18。[利用体験](../../architecture/character-2d-3d-concept.md)・[両Playerの調査](../../research/player-responsibility-comparison.md)・[責務の合意](../../architecture/stage-and-runtime-boundaries.md)に基づく。[Phase 1の実測](../reviews/player-3d-feasibility/_map.md)から、Stageの再構成に先立ちPhase 1.5を開始した。

| 段階 | 到達点 | 次へ進む判断 |
|---|---|---|
| 1　[技術検証](player-3d-feasibility-plan.md) | 独立したWindowsアプリでRemie v1.7を自然に動かす。2Dと3Dの透過出力を個別に実証する | 本人の実機所感と送受信の実測をもとに、統合する価値、残る制約、入力と出力の境界を判断する |
| 1.5　[2D Runtimeの性能改善](runtime-core-performance-plan.md) | 変形品質を維持し、両モデルの評価を高速化する | 同一入力の出力比較とNative・OBSの実測で効果と残る制約を確認する |
| 2　[Stageと既存2Dの再構成](player-stage-phase2-plan.md) | 1 Playerに1 Stage。人物の共有登録、個別の選択・構図、独立して停止できるBrowser Source・Spout2を導入 | 既存の2D、校正、ブラウザソース、Cockpitとの接続、二人の独立運用が保たれる |
| 3　[3Dの正式な制作・再生経路と配信枠](player-stage-phase3-plan.md) | Unity側の専用Exporterと3D Runtimeを接続し、同じキャラクターに姿を追加できる | 片方だけでも両方でも起動できる。Stageの出力先と配信枠を保って姿を切り替えられる |
| 4　[通常環境への移行](player-stage-phase4-plan.md) | いつもの起動、選択、校正、OBS受信、終了と再開を配信開始直前まで通す | Remieだけを切り替えてもOBSの再設定が要らず、隣のチャッピーが動き続ける |
| 5　UI整理と3Dの左右ミラーリング | 普段の操作に必要な情報を見つけやすくし、2Dで使っている動きの左右ミラーリングを3Dでも使えるようにする | 画面構成、反転する動きの範囲、設定の持ち方はこれから議論する |
| 6　実配信 | 整理したUIで二人の実配信を通す | 長時間の実運用での判断基準は別途決める |

Phase 1で判明した問題は、該当する経路に絞って再検証する。たとえば2D送信が不成立なら、3Dの自然さの結論とは分けて出力案を見直す。既存の起動経路やOBSの配信設定を実験で置き換えない。
