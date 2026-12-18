# Wave 5 A　Player 構成比較図の独立レビュー

**合格（修正後、2 / 2）。** [比較図](../../../architecture/player-comparison/index.html)の初期表示だけで、本人の Stage で 3D に切り替える間も相方は別の Stage で 2D を続けること、本人の Browser が透明になり、Spout2 を使うことが分かる。「変更前 → Phase 3」でも同じ位置で比較でき、以前の接続やファイル名を覚えておく必要はなかった。

## 設計と実装の照合

[Phase 3 の合意](../../../architecture/stage-phase3-decisions.md)、[Stage の責務](../../../architecture/stage-and-runtime-boundaries.md)、[Phase 2 の保存単位](../../../architecture/stage-phase2-decisions.md)、[Wave 5 計画](../../orchestration/player-stage-phase3-plan.md)、[実ファイルからの構造レビュー](w5-structure.md)を基準にした。図の `_map.md`、`index.html`、`architecture.js`、`flows.js`、`app.js`、`style.css` の差分と作業ツリーを読み、次の順で実装と照合した。

| 図で追った箇所 | ソースとの照合結果 |
|---|---|
| 全体図 → Player 内部 → Stage | 変更前の `runtime-player-main.ts` が入力や窓を直接組み立てていた。Phase 2 ではスロット確保後に Stage を作り、選択を初期化して出力を復元する。現行の [main](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) と [Stage](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) から、3D 子の寿命、プレビューの表示、スロットの解放が別であると追える。 |
| 人物を選択 → モデルを交換 | 2D はフォルダー、3D は manifest を登録する。種別・実フォルダー・packageId と [登録簿の modelId](../../../../../apps/runtime-player/src/main/characters/character-registry.ts) の違いが明記された。[共通の読込処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) → [形式別の接続](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) → [Unity の起動と解放](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts) の順で要求受理、旧送信停止、旧子の終了確認と新しい姿の保存を追えた。 |
| 本人が動く → 2D から 3D へ | [入力の組み立て](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)で UDP の受信元は一つ。2D の割当と別に 3D 用の観測・校正を送り、[応答待ち](../../../../../apps/runtime-player/src/main/stage/three-d/input-delivery.ts)では次の最新 1 件を保持。[StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) で身体を更新し、初描画後に ready を返す。相方の Channel は自律側に残る。 |
| 配信枠を広げる → OBS へ出力 | [操作部品](../../../../../apps/runtime-player/src/control/outputs/stage-frame-controls.tsx)で左右各 270 の拡張と 2/3 出力を選べる。1620 × 1920 の範囲を 1080 × 1280 px で送る例と一致。枠は Stage 別、位置・倍率は Stage と姿の組で保存。[出力管理](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts)の `setRuntime` と [Spout2 の切替](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.ts) から、2D 専用窓・ヘルパー、3D の Unity 直接送信・ヘルパー検査、Browser が ON の時の透明化と復帰を区別できる。 |
| ファイル配置 → Exporter / Windows 版の配布 | [制作側](../../../../../packages/stage3d-exporter/Editor/StageExporter.cs)で Unity 2022.3.22f1 の Windows 用モデルを作る。[配布設定](../../../../../apps/runtime-player/package.json)では送信ヘルパーと Unity 実行環境を同梱し、[梱包前検査](../../../../../apps/runtime-player/scripts/check-stage3d-resources.mjs)で Unity 側のモデル混入を検出する。 |

## ローカル動作と再現方法

- リポジトリ直下で `git diff 121fa4cd -- discussion/runtime-player/architecture/player-comparison` と過去 2 時点の `git show` を確認。Chromium で `index.html` を `file://` から開き、33 責務の詳細を展開した。過去の表示パスを `git ls-tree -r --name-only` と突き合わせ、変更前 `b6f93390` は 21 / 21、Phase 2 `121fa4cd` は 53 / 53 が一致。現行ソースはリンクの絶対パスと実在を照合し 103 / 103、「資料と前提」14 / 14、案内 Markdown 16 / 16 が到達可能だった。実装パス数は重複を除いた。
- Playwright と GPU 無効のヘッドレス Chromium を使用。幅 320、390、949、950、1024、1280、1440、1920 px で比較 3 組ごとに全体図、内部図、9 操作、配置一覧とツリーを表示。計 312 状態で画面の横溢れ、主要な枠内の文字のはみ出し、ページ例外は検出されなかった。全体図の変更点強調、内部図の 2D / 3D の矢印、狭い画面での配信枠の片側拡大も画面で確認した。
- 初回は「左右を広げる」と「解像度を指定」が同じ責務を持ち、ホバー時に両側 4 行が強調された。修正後に再読込し、全比較組・全操作の各行に対するポインターとフォーカス計 516 件で、同じ番号の左右 2 行だけが強調された。該当箇所では詳細を閉じた後と Tab 移動も確認した。
- 配置一覧とツリーの両方で `StageExporter.cs`、`runtime-session.ts`、`check-stage3d-resources.mjs` を検索し、該当リンクを確認した。モデル読込の詳細から配置へ移動して現行 `.ts` リンクを開くと、検証ブラウザでは対象ファイルのダウンロードになった。案内にも、エディターで開く場合は表示パスを使える旨が追記された。

## 判定と留保

初期表示を直近 2 時点とし、過去の配置をコミット付きの文字列、現行だけをローカルリンクで示す判断は妥当。実装と異なる旧図の 3D 候補パスは残っていない。旧送信の停止時点は「確定時」から「交換要求を受け付けた時点」に明確化され、幅 320 px でも詳細の説明とリンクを確認できた。`node --check` で `architecture.js`、`git diff --check` で比較図の変更を検査し、いずれも合格。図の修正要求は残っていない。製品を起動する計測、実機 GPU、OBS での実配信は本レビューの対象外。
