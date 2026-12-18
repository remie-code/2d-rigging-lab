# Wave 3 E　Player の描画と運用確認

**判定　隔離した Stage の比較、選定した回帰試験、展開版の更新は合格（正式計測 1 周）。** [計画](../../orchestration/runtime-core-performance-plan.md)の 60 fps には全条件で届かなかった。本人単独では Native が 17.7 → 55.2 fps、Browser が 18.0 → 47.6 fps。更新した製品の起動、実 OBS での表示速度と本人の実機での動き・見た目は未確認。

## 描画結果と再現

2026-12-18、Electron 42.4.1、GeForce RTX 4070 SUPER、DPR 1、60 Hz 指定。Native は 1127×920、Browser は 800×600 の非表示窓で WebGL2 を使用。Browser は同梱の描画アダプターに直接入力する。二人同時は別々のレンダラープロセスで同じ時間帯に計測した。

準備 2 秒、各条件・各版 10 秒を 1 回ずつ実施。表は旧版 → 候補。Stage は入力評価から描画呼び出しが戻るまでの中央値 / p95（ms）。完了の観測時刻が計測開始以上、終了未満の件数を秒数で割って fps を求めた。GPU の処理完了や画面表示は含まない。

| 引数 | 対象 | 保存 ID | 完了件数 | fps | Stage 中央値 / p95（ms） |
|---|---|---|---:|---:|---:|
| `native self` | 本人 | `9bNuto` → `ZYVdbt` | 177 → 552 | 17.7 → 55.2 | 57.00 / 60.5 → 12.55 / 21.3 |
| `browser self` | 本人 | `6RaW2B` → `2IXHNK` | 180 → 476 | 18.0 → 47.6 | 56.10 / 59.1 → 12.15 / 15.7 |
| `native chappy` | チャッピー | `HrXuT9` → `OfrbW9` | 156 → 551 | 15.6 → 55.1 | 63.50 / 69.5 → 15.10 / 19.1 |
| `browser chappy` | チャッピー | `ttjNCf` → `L3wiRS` | 154 → 579 | 15.4 → 57.9 | 64.40 / 71.4 → 14.80 / 17.8 |
| `native both` | 本人 | `gIFsRo` → `T2jc7C` | 165 → 528 | 16.5 → 52.8 | 60.30 / 71.1 → 15.15 / 22.8 |
| 同上 | チャッピー | 同上 | 142 → 532 | 14.2 → 53.2 | 68.15 / 77.7 → 17.60 / 23.5 |
| `browser both` | 本人 | `QKghx8` → `7KRb0a` | 162 → 440 | 16.2 → 44.0 | 61.05 / 72.1 → 14.80 / 19.8 |
| 同上 | チャッピー | 同上 | 145 → 532 | 14.5 → 53.2 | 67.90 / 77.8 → 16.60 / 21.5 |

Git 除外先は `experiments/runtime-core-performance/player/local/stage-<ID>/`。[共通入力](w0-inputs.md)と同じモデル・設定で、リポジトリ直下から `node experiments/runtime-core-performance/player/run.mjs` に表の引数を順に渡す。各組は末尾に `--baseline` を付けた旧版、次に指定なしの候補を直列実行する。同時の各組は 2 窓で 1 回。最後に候補だけ `browser both 60` を実行する。[手順と計測範囲](../../../../../experiments/runtime-core-performance/player/README.md)を参照。

## 60 秒の同時運転とメモリ

候補の Browser 同時（`mbXcMC`）で本人 2,978 件、49.63 fps、Stage 12.30 / 18.9 ms、チャッピー 3,365 件、56.08 fps、16.00 / 21.3 ms。期間内 60 標本（0.516～59.930 秒）のワーキングセットは本人 738.5 → 632.3 MiB、チャッピー 784.9 → 670.8 MiB。各窓の標本最大は 751.4、804.7 MiB。

メインプロセス（`Browser`）では 10 標本ごとの平均が 415.5 から 802.1 MiB に増えた。58.920 秒に最大 1,342.664 MiB、59.930 秒に 220.680 MiB。60.006 秒の終了後標本は除外した。急減は入力クリア・再読込の前に生じている。入力保持や計測負荷も含み、増減の原因や長時間の安定性は未確定。[A の独立集計](w3-measure.md)に処理時間と完了間隔の差、短時間のメモリ増加も記録した。

## 実装と記録の独立照合

- [再生と隔離](../../../../../experiments/runtime-core-performance/player/REVIEW.md)および[旧版切替](../../../../../experiments/runtime-core-performance/player/BASELINE-REVIEW.md)の準備時に Node 24.19.0 で構文 8 本とテスト 9 件が合格した。実測の再実行は行わず、保存された 13 回・延べ 18 窓の全 13,104 行を確認。計測内 11,814 行から件数、fps、Stage・入力評価・姿勢評価・描画の中央値、p95、最大を独立に再計算し、全て集計と一致した。
- 各 `plan.json` と `summary.json` の計画が一致。Core 本体の変更 5 件は旧版の Git オブジェクト `4e78939d` と候補の作業ツリーから SHA-256 を再計算し、各版の選択値と照合した。5 件とも `loadedBy`・`renderedBy` に preload を確認。実バンドル 26 本を再ハッシュし、main は共通（先頭 `dd662e242f19`）、preload は旧版 `df405b79a592`、候補 `30507fbb8533` で版内の差なし。
- 各窓で準備と境界を含む投入数、予定描画数、コンパイル済み評価数、評価・インスタンス両キャッシュのヒット増分が一致した。再コンパイル、一時インスタンス、公開スナップショット、キャッシュ無効化の増分は 0。全窓で計測後の入力クリア時の無効化と即時描画、再開、同じ Export の再読込後の描画検査が通った。完了記録と[検査の実装](../../../../../experiments/runtime-core-performance/player/preload.mjs)を照合した。
- [B の品質確認](w3-quality.md)のとおり、実時間に合わせて最新入力を選ぶため、版ごとに評価する入力列や物理履歴は異なる。実受信時の滞留、回線、OBS・CEF、実際の校正操作、画素や動きの一致はこの隔離試験では評価できない。

## 関連機能の回帰

選定した **46 ファイル・316 件が全て合格**。Git 除外先 `experiments/runtime-core-performance/player/local/regression-671374ff8b594cb2bcd313970e04687c/` の `*-retry.txt` 3 本を読み、各ファイルの件数を足し直して Vitest 3.1.4 の集計と照合した。

| 対象 | ファイル数 | 件数 | 主な確認範囲 |
|---|---:|---:|---|
| Runtime Player | 36 | 207 | Stage の集約・休止・復帰、Browser Source、入力・校正・割当、Export 読込と復元 |
| Editor | 8 | 105 | Viewer、canvas-evaluation、Runtime Export 画面 |
| Authoring Host | 2 | 4 | run-render-view-command、evaluated-bounds |

初回の `runtime-player.txt` は pnpm のシンボリックリンク作成時に `EPERM` で停止。担当者の報告では権限申請後にオフラインで再実行し、`UPDATE_RESOLVER_GOLDEN` は未設定。追試には各アプリのディレクトリで `pnpm.cmd exec vitest run` に各ログの `src/` 以下の対象ファイルを指定する。

## 普段使う展開版の更新

同じ回帰ログの保存先にある `pack.txt` と `pack-verify.json` を確認した。担当者は起動中の Runtime Player がないことを確かめ、`npm_config_offline=true`・`CSC_IDENTITY_AUTO_DISCOVERY=false` で次を実行した。ローカルの Electron 42.4.1 を使用し、型検査、ビルド、Windows x64 の展開版作成が完了した。ポータブル版 `dist/Runtime Player 0.0.0.exe` は更新していない。

```powershell
pnpm.cmd --dir apps/runtime-player run pack --config.electronDist=node_modules/electron/dist --publish never
```

| `apps/runtime-player/dist/win-unpacked/` 以下 | 独立に再計算した SHA-256 |
|---|---|
| `Runtime Player.exe` | `889e62f45a7d8ad7b5e3dea34287e4a9353c68a944fcf568defd70734c78dc11` |
| `resources/app.asar` | `55e506743f77033dc234ed674307f0fd52d9c4b2d4b90715713cdc4cdbe82204` |

両値は記録と一致した。ASAR のヘッダーから `out/` 以下を独立に列挙し、ビルド出力と **13 / 13 件**で相対パス、バイト列、記録された SHA-256 が一致した。共通の Stage 描画コードには候補の `hasFiniteControlPointSums` と `applyOrderedKeyformTargetPatches` が含まれる。

本人の実機では同じ設定で Native 単独と実 OBS の Browser Source 1 接続を各 10 秒計測し、まばたき、口、首や髪の追従、重なり、二人同時の滑らかさを確認する。今回の隔離試験だけでは配信中にどこまで余裕があるかを確定できない。
