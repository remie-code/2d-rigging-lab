# Wave 2 E　旧版 Core への切替の独立レビュー

**判定　合格（ループ 1 / 1）。** [計画](../../../discussion/runtime-player/implementation/orchestration/runtime-core-performance-plan.md)の基点 `4e78939dab6509ab11e4104246ab7171b1980848` と現行の Core を切り替える準備を確認した。対象は [読込処理](core-source.mjs)、[テスト](core-source.test.mjs)、[実行処理](run.mjs)、[手順](README.md)。実際のバンドルへの反映は Wave 3 で確認する。

## 実差分の照合

レビュー時の HEAD は基点と同じ。独立に `git diff --name-only 4e78939d -- packages/runtime-core` と `git ls-files --others --exclude-standard -- packages/runtime-core` を実行し、変更済み本体 5 件、変更済みテスト 2 件、未追跡テスト 1 件を確認した。Core の src 以下に Git 除外対象の未追跡ファイルはなかった。

両モードの `prepareCore` を実際の作業ツリーで呼び、5 件の絶対パスを `preload` 用フックの `load` に直接渡した。旧版が `git show` から返す内容は独立に取得した `git cat-file blob 4e78939d:<path>` と、現行版はディスク上の内容と全件バイト単位で一致した。旧版と現行版は各ファイルで異なり、検証前後のディスク上の 5 件は同一だった。下表は再計算し、記録用の値と照合した SHA-256 の先頭 12 桁。

| packages/runtime-core/src/ 以下 | 旧版 | 現行版 |
|---|---|---|
| keyform-target-application.ts | `10f257f5cb2b` | `fdd12d24c72c` |
| rig-control-evaluation.ts | `18e58712d829` | `eb64968dfccf` |
| rig-control-transform.ts | `ebc8cf6fe786` | `c19b5eac4343` |
| rig-control-warp-lattice.ts | `467e5224ea13` | `396bc4885e6b` |
| snapshot.ts | `2ce2d5b4f4ee` | `4fef396057e2` |

除外一覧は `keyform-target-application.test.ts`、`rig-control-evaluated-control-points.test.ts`、`rig-control-transform.test.ts` と一致した。Git の改行変換予告が出たため、現行版のハッシュは作業ツリーの生バイトで比較した。

## 検査範囲と残件

- [実行処理](run.mjs)の既定は現行版で、`--baseline` を指定すると Core の変更ソースだけをメモリ上で切り替える。両モードで同じ仕組みを main と preload に適用し、ビルド後に差分を再確認してから Electron を起動する。Git への書込み処理はない。
- Node 24.19.0 で `node --check` は全 8 本、`node --test experiments/runtime-core-performance/player/replay.test.mjs experiments/runtime-core-performance/player/core-source.test.mjs` は全 9 件が合格。対象外の追加・削除やフック迂回、ビルド中の変更を拒否するテストも確認した。
- 今回の `generateBundle` の検査には模擬したモジュール一覧を使った。実際に Vite が解決したファイルや最終出力への寄与は未確認。フックは未使用ファイルを許容するため、Wave 3 では両版の `plan.core.changes` の対象一覧と `candidateSha256` の一致を確かめ、各 `selectedSha256`、`loadedBy`、`renderedBy`、`bundleHashes` を照合する。今回の 5 件は [Core の入口](../../../packages/runtime-core/src/index.ts)から直接または間接に参照されており、preload への反映が欠ける場合は原因を調べてから比較に使う。
- Vite、ビルド、Electron、実モデル、実機計測は未実行。追加の要修正点はない。
