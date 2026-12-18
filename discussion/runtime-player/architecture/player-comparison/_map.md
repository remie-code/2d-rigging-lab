# Player 構成の比較資料

[index.html](index.html) を手元のブラウザで開く。同じディレクトリのスクリプトとスタイルを使うため、サーバーの起動は不要。全体図、Player 内部、8 つの操作、ファイル配置を切り替え、任意の 2 段階を比較できる。

| 段階 | パスの読み方 |
|---|---|
| 変更前 | Phase 1.5 完了時の `b6f93390` の配置。当時のファイルはリポジトリ直下で `git show b6f93390:apps/runtime-player/src/main/runtime-player-main.ts` のように確認する |
| Phase 2 実装 | 一覧とツリーのパスから作業ツリーのソースを開く。責務名を選ぶと、詳細で関連ファイルと変更理由も確認できる |
| Phase 3 構想 | 2D は既存の入口を継続すると仮定。3D の配置候補は未確定。リンクは付けていない |

パスは原則 `apps/runtime-player/src/` 基準。`apps/` と `packages/` で始まるものはリポジトリ直下から辿る。

## 当初案から変わった点

- Editor で書き出した 2D の姿を Player の Control で登録する。登録と表示の切替は別操作。起動時はモデルを適用する前に出力の復元を始める。
- モデル読込は `main/runtime-export-loader/` を拡張し、2D の割当は `main/models/two-d/mapping/` に分離した。Channel のサーバーは `main/controllers/autonomous/control-channel/` に移し、契約は `main/control-channel/contract/` に残した。
- 出力管理は `main/outputs/`、配布は `main/stage/stage-output.ts`。プレビューとブラウザ内の描画は `stage/`、Browser のサーバーは `main/broadcast-source/` を引き続き使う。Spout2 は `main/outputs/spout2/`、専用描画窓の `outputs/spout2/`、送信機の `apps/runtime-player/native/spout2/` に分けた。

## 構成と根拠

| ファイル | 内容 |
|---|---|
| [architecture.js](architecture.js) | 責務、各段階の説明とパス、関連する実装 |
| [flows.js](flows.js) | 同じ操作を各段階でどう処理するかを示す 8 例 |
| [app.js](app.js) | 比較図、操作、ファイル検索と詳細表示 |
| [icons.js](icons.js)・[style.css](style.css) | 図の記号、配色、画面幅に応じた配置 |

[変更前の棚卸し](../../research/runtime-player-responsibilities.md)・[Stage の構成方針](../stage-and-runtime-boundaries.md)・[Phase 2 の合意事項](../stage-phase2-decisions.md)・[計画](../../implementation/orchestration/player-stage-phase2-plan.md)・[検証と判定](../../implementation/reviews/player-stage-phase2/_map.md)。実機検証の範囲や性能は検証記録を参照。
