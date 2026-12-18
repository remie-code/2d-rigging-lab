# Wave 2 A　2D の配置変更と依存の検査

[計画](../../orchestration/player-stage-phase2-plan.md)・[Wave 1 で決めた受け渡し](w1-a.md)。対象は [Runtime Player の境界テスト](../../../../../apps/runtime-player/src/runtime-player-boundary.test.ts)。機能の接続と全体試験は Wave 3 で行う。

## 分担と移動先

- D が 2D の評価と描画を [evaluation](../../../../../apps/runtime-player/src/runtimes/two-d/evaluation/) と [renderer](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/) に移動した。確認時の製品コードはそれぞれ 4 ファイルと 8 ファイル。画面・試験・計測器の参照更新と Browser 開発用の配信許可の変更も D が担当した。
- C が入力・自律・2D のパラメータ変換を移す際、`main/stage/` とそのテスト、`main/runtime-player-main.test.ts`、`main/stage-motion/` の参照も C が更新する。A と同じファイルを同時に編集せず、接続に使う関数の振る舞いは Wave 1 の契約に従う。
- E の描画側は `src/outputs/spout2/`、専用 preload は `src/preload/spout2-*`、窓と送信管理は `src/main/outputs/spout2/`。main 内の出力管理から、同名の renderer 側へ依存していないことを検査する。

## 参照の確認

リポジトリ直下で次を実行した。D の移動直後は該当なし。開発用 URL の拒否試験が追加された後は、そのテストデータ 2 件だけが一致した。テストを除く製品と二つの実験は 0 件。履歴文書は対象外。

```powershell
rg -n 'stage/stage-renderer/|stage/runtime-evaluation/' apps/runtime-player experiments/runtime-core-performance experiments/player-2d-spout -g '!*.md'
rg -n 'stage/stage-renderer/|stage/runtime-evaluation/' apps/runtime-player experiments/runtime-core-performance experiments/player-2d-spout -g '!*.md' -g '!*.test.ts'
```

## 独立レビュー（ループ 1）

**判定は Wave 2 A 合格。** 今回の境界検査に修正要求はない。

- **設計適合**　`runtimes/two-d/` は必ず走査し、評価 4 ファイルと描画 8 ファイルのうち `runtime-export-pose-evaluator.ts` と `static-stage-canvas-renderer.ts` が検査対象に含まれることも照合する。描画側と shared から main・Node 組み込みモジュール・Electron への直接依存、main から描画側への直接依存、2D から Control・Stage 窓・出力への逆依存を検査する。実ファイルでは Stage 窓、Browser、Spout2 の各表示先が移動後の描画器を参照する。上記の旧パス検索も再実行し、拒否試験の 2 件だけが一致した。
- **独立再実行**　`apps/runtime-player` で `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 src/runtime-player-boundary.test.ts` を実行。`src/outputs/` がない時点と、[Spout2 の描画ファイル](../../../../../apps/runtime-player/src/outputs/spout2/spout2-renderer.ts)が加わった後の両方で 1 ファイル 10 件が成功した。模擬パスでも main 内の同名ディレクトリと描画先、専用 preload を区別できた。
- **未検証点**　検査はソースに明記された直接参照を対象とし、動的に組み立てるパスや推移的依存は追跡しない。全体試験、機能接続、実機 GPU、本人の設定・配信環境は今回の確認範囲外。
