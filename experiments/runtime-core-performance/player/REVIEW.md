# Wave 2 E　Stage 計測準備の独立レビュー

**最終判定　合格（ループ 2 / 2）。** 初回の時刻境界の誤差は解消した。Wave 3 の計測準備について追加の要修正点はない。

## ループ 2　境界修正の独立再検証

[replay.mjs](replay.mjs) は 60 Hz の区間番号と最新入力の探索に共通の 1 ピコ秒（10⁻⁹ ms）の許容幅を設けた。Stage に渡す物理計算用の時刻は入力列から求めた元の値を保つ。[テスト](replay.test.mjs)は準備 120 件と 6 周分の 3,600 件を通した区間・フレーム番号の一致、および境界の 10 ピコ秒前での先取り防止を追加した。

Node 24.19.0 で構文全 6 本とテスト全 7 件の合格を独立に確認した。下記の初回再現手順で両条件とも 600 / 600 件が一致。さらに 60 秒間の各時刻を一律 0、±10 ピコ秒、0.01 ms、8 ms ずらした 5 条件を別途試し、すべて 3,600 / 3,600 件が期待する入力番号と一致した。10 ピコ秒早い条件では直前の番号を期待値とした。これは再生ロジックの確認で、実際の描画速度は未計測。

## ループ 1　要修正

[計画](../../../discussion/runtime-player/implementation/orchestration/runtime-core-performance-plan.md)に照らし、[実行手順](README.md)、`.gitignore`、全 6 本の mjs を確認した。実機での性能判定は Wave 3 に残す。

**時刻境界で有効な入力を飛ばす。** 修正前の [replay.mjs](replay.mjs) の 19 行目の区間番号と 22～28 行目の入力探索で、同一の時刻を異なる計算で求めていた。[Wave 0 生成器](../inputs/generate.mjs)のチャッピーと同じ時間差で、負荷も遅延もない 60 Hz の呼び出しを模擬した。計測区間 600 回のうち 472 回だけが値を返し、うちフレーム番号が期待どおりなのは 174 回。呼び出しを一律 0.00000001 ms 後ろにずらすと 600 回とも一致した。これは合成した時刻の境界試験で、実環境の fps 低下量は未確定。

下記をこのディレクトリから Node の ES モジュールとして実行し、修正前後で比較した。

```js
import { createReplay, makePlan } from "./replay.mjs";
const frames = Array.from({ length: 601 }, (_, i) => ({
  deltaTimeMs: i ? 1000 / 60 : 0, parameterValues: {}
}));
for (const shift of [0, 1e-8]) {
  const next = createReplay(frames, { periodMs: 10000, offsetMs: 10000 },
    makePlan(["browser", "chappy"]));
  let offered = 0, matching = 0;
  for (let i = -120; i < 600; i++) {
    const frame = next(i * 1000 / 60 + shift);
    if (i >= 0 && frame) {
      offered++;
      if (frame.frameIndex === i) matching++;
    }
  }
  console.log({ shift, offered, matching });
}
```

区間と入力探索の両方で浮動小数点誤差を吸収し、準備区間、周回直後、等間隔の全件をテストに加えるよう依頼した。実際に遅れたときの最新値選択と再送防止は維持する。

## 適合した点

- [run.mjs](run.mjs) と [main.mjs](main.mjs) は [先行実験](../../player-2d-spout/) の独立した Electron 実行方式を使う。実行ごとに新規出力先と専用プロファイルを作り、非表示の窓とローカル IPC を使う。通常の Player、OBS、Spout 送信、配信設定、受信ポートを操作する経路は見当たらない。`git check-ignore -v` で `local/stage-test/summary.json` の除外を確認した。
- [report.mjs](report.mjs) のモデル別パス、版、入力・設定のハッシュは [Wave 0 記録](../../../discussion/runtime-player/implementation/reviews/runtime-core-performance/w0-inputs.md)と一致。実行時は [共通入力](../inputs/README.md)の構造、元の manifest と model、設定、フレーム列を照合する。テクスチャは [既存ローダー](../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts) が manifest のダイジェストと照合する。
- [preload.mjs](preload.mjs) は [Native Stage](../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts) と同じ描画器を包む [Browser Source アダプター](../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts)を別々に通す。rAF 後の評価、描画、キャッシュヒット等の増分を調べ、完了時刻で集計する。二窓は開始時刻を共有し、両窓の終了まで再読込とファイル出力を待つ。プロセス別メモリは準備前から計測終了まで約 1 秒間隔。計測後は入力クリア時の無効化と即時描画、再開、同一 Export の再読込後のライブ描画を検査する。
- [Wave 1](../../../discussion/runtime-player/implementation/reviews/runtime-core-performance/w1-measure.md) では描画入力作成の合計時間のうち Core が本人 98.08%、チャッピー 97.85%。この段階で Player 製品コードの変更を見送る判断は妥当。普段の `apps/runtime-player/dist/win-unpacked/Runtime Player.exe` の存在と [pack の定義](../../../apps/runtime-player/package.json)を確認した。更新コマンドは `pnpm.cmd --dir apps/runtime-player run pack`。

## 独立確認と Wave 3 の残件

Node 24.19.0 で `node --check` 全 6 本、`node --test experiments/runtime-core-performance/player/replay.test.mjs` は初回 5 件、修正後 7 件が合格した。Electron、ビルド、実モデル、製品回帰は未実行。

Wave 3 では二窓の生標本の重なり、GPU 名、計測中の一時コンパイル・一時インスタンス・公開 snapshot の増分、メモリ推移を確認する。メモリには保持中の入力、標本、GC が影響する。完了件数には入力間隔や rAF の揺れも影響し、WebGL の処理完了や実表示の fps は測れない。通信、実際の滞留時の入力集約、校正操作、実機の再接続、OBS での見た目は別途確認する。

回帰候補は Player の Stage（frame-pacing、live-suspension）、Browser Source クライアント、入力セッション・校正・マッピング、Export 再読込、Editor の Viewer と canvas-evaluation、Authoring Host の run-render-view-command と evaluated-bounds が妥当。入力の集約・復帰、親子の変形、表示範囲と PNG 出力を補える。
