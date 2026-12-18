# Player 構成の比較資料

[index.html](index.html) を手元のブラウザで開く。同じディレクトリのスクリプトとスタイルを使うため、サーバーの起動は不要。最初は Phase 2 と Phase 3 が並ぶ。上部で任意の 2 段階を選び、全体図、Player 内部、9 つの操作、ファイル配置を切り替える。

| 段階 | パスの読み方 |
|---|---|
| 変更前 | Phase 1.5 完了時の `b6f93390` の配置 |
| Phase 2 | Stage を導入した `121fa4cd` の配置 |
| Phase 3 | 作業ツリーの実装。パスから現在のソースを開ける |

パスは原則 `apps/runtime-player/src/` 基準。`apps/` と `packages/` で始まるものはリポジトリ直下から辿る。当時のファイルはリポジトリ直下で `git show 121fa4cd:apps/runtime-player/src/main/stage/runtime-player-stage.ts` のように確認する。 ブラウザによってはソースがダウンロードされるため、図に表示されたパスを使ってエディターでも開ける。

## 変更を追う

- **全体図**で本人と相方の Stage を比較する。マウスを重ねると対応箇所が強調され、クリックすると 3 段階の説明と関連ファイルが開く。変更点の強調、片側の拡大も使える。
- **Player 内部**の「モデル読込」から両形式の交換順序を決める `main/runtime-export-loader/runtime-export-load-workflow.ts` に進む。「3D Runtime」では Unity の初描画とプレビュー、「Spout2」では 2D 専用窓・送信ヘルパーと 3D の Unity 送信・Player 側の検査を追える。Browser が ON なら 3D の間は透明になり、2D に戻ると復帰する。
- **操作の流れ**の「2D から 3D へ」で制作、登録、表示、入力、構図、送信の交代を辿る。「配信枠を広げる」では各 Stage の配信範囲と解像度を変える。モデルごとの位置と倍率は別に保存される。
- **ファイル配置**では責務名と関連ファイルのパスを検索できる。責務名で詳細を開き、入口のフォルダーを確認するときはツリーに切り替える。例として `StageExporter.cs` で制作側、`runtime-session.ts` で子の制御、`check-stage3d-resources.mjs` で配布前検査を探せる。

## 構成と根拠

| ファイル | 内容 |
|---|---|
| [architecture.js](architecture.js) | 責務、段階ごとの説明、入口と関連ファイル |
| [flows.js](flows.js) | 同じ操作を各段階でどう処理するかを示す 9 例 |
| [app.js](app.js) | 比較図、操作、ファイル検索と詳細表示 |
| [icons.js](icons.js)・[style.css](style.css) | 図の記号、配色、画面幅に応じた配置 |

[変更前の棚卸し](../../research/runtime-player-responsibilities.md)・[Stage の構成方針](../stage-and-runtime-boundaries.md)・[Phase 2 の合意事項](../stage-phase2-decisions.md)・[Phase 2 の計画](../../implementation/orchestration/player-stage-phase2-plan.md)・[Phase 2 の検証と判定](../../implementation/reviews/player-stage-phase2/_map.md)。

[Phase 3 の合意事項](../stage-phase3-decisions.md)・[Phase 3 の計画](../../implementation/orchestration/player-stage-phase3-plan.md)・[実ファイルからの構造レビュー](../../implementation/reviews/player-stage-phase3/w5-structure.md)・[Phase 3 の検証と判定](../../implementation/reviews/player-stage-phase3/_map.md)。切替の空白は[隔離した受信機での測定](../../implementation/reviews/player-stage-phase3/w4-f.md)を参照。実配信は Phase 4 の対象。
