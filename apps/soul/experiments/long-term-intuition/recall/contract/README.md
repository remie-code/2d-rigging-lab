# 想起実験の共通形式（第2回）

実験ディレクトリ `apps/soul/experiments/long-term-intuition` から実行する。検証は読み取り専用で、ローカル資料の本文を出力しない。

```sh
node --test recall/contract/contract.test.mjs
node recall/contract/verify.mjs --manifest-only
node recall/contract/verify.mjs
```

2番目は `stimuli/clips.json` と `tmp/stimuli/<clipId>/manifest.json` の照合のみ。3番目はさらに `tmp/recall/past/<clipId>.json` と `tmp/recall/present/<clipId>.json` の全6ファイルを要求する。生成物は Git 管理外の `tmp/` に置く。

| 両側の必須項目 | 意味 |
| --- | --- |
| `schemaVersion` | 数値の 1 |
| `clipId`, `broadcastDate` | 元クリップと同じ識別子と配信日 |
| `version` | 各側で固定した資料の版を表す空でない文字列 |
| `evidence` | 出典に戻れる参照文字列を1件以上含む配列 |
| `missing` | 欠落内容を示す文字列の配列。欠落がなければ `[]` |

現在側には `points` が必須。元の `manifest.speech` の順に `pointId`（クリップID、コロン、0始まりの添字。例 `elden:0`）と元の `startMs`, `endMs`, `availableMs`, `speaker`, `text` を保持する。比較は発言が利用可能になった `availableMs` で行う。各点の時刻はクリップ先頭を0とする整数ミリ秒で、録画内のクリップ開始位置 `manifest.startMs` を加算しない。`0 ≤ startMs < endMs ≤ availableMs < durationMs` を満たす。

配信者の69点（arknights 28、elden 12、endfield 29）を全条件で共有する。補完や本人の発声の採否は別の項目に保持し、比較点に追加しない。各側は独自項目を追加できる。過去の版の選定根拠と発声の完了確認、重なり、末尾越えの判定は各側で検証する。
