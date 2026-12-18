# Wave 0 D　2D の出力と性能の比較基準

**判定　[Phase 1.5 の保存結果](../runtime-core-performance/_map.md)を再利用できる。** [Phase 2](../../orchestration/player-stage-phase2-plan.md) の起点は高速化済みの `b6f93390`。品質の初回記録は高速化前の `4e78939d` で、採用版との一致を再確認した。性能は採用版を基準にする。`player/run.mjs --baseline` は現行 Player の Core だけを `4e78939d` に戻すため、Phase 2 の変更前 Player は再現できない。対照を再計測する場合は `b6f93390` と候補を別々に用意し、両方とも同フラグを外す。

## 変更する範囲

A が検証・読込を済ませた `RuntimeExportLoadedPayload` と C が作る 2D パラメータを受け、D が姿勢・物理評価、モデルインスタンスと評価キャッシュ、描画シーン生成、WebGL 描画を担う。[現行 Stage](../../../../../apps/runtime-player/src/stage/) の `runtime-evaluation/` と `stage-renderer/` の該当部分を `runtimes/two-d/` へ整理する。モデル交換時は前の状態とキャッシュを破棄し、プレビューと Browser の既存 API、入力クリア・復帰・再読込・終了時の解放を保つ。構図の保存は B、表示先と送信の制御は E。共有箇所の変更と境界テストの走査範囲は A と調整する。

移動時は [比較器と計測器](../../../../../experiments/runtime-core-performance/) の `quality/player.mjs`、`bench/stage.mjs`（評価とキャッシュ）、`player/preload.mjs`（Native と Browser）、`player/main.mjs`（ローダー）の直接 import も確認する。比較器が製品と同じ経路を通るようにする。

## 評価結果と代表画像

[固定入力](../runtime-core-performance/w0-inputs.md)と [品質比較手順](../../../../../experiments/runtime-core-performance/quality/README.md)を使う。各区間は既定のバリアント・物理で初期化し、初期 snapshot 1 件から状態を引き継いで連続評価する。区間前の物理履歴は含めない。

| モデル | 入力の区間（両端を含む） | PNG のフレーム |
|---|---|---|
| 本人 r2242 | 2600–2699、4058–4093（追跡復帰） | 2600、2650、2699、4076 |
| チャッピー r844 | 140–239、466–501（笑い始めと戻り） | 140、190、239、484 |

候補は未使用の出力名で `compare` を実行し、`w0-base-self` と `w0-base-chappy` を維持する。モデル・素材・入力・設定・区間の同一性を確認し、各 136 フレーム＋初期 2 件、計 **276 件**で Core とシーンの全頂点、非表示を含む可視性・不透明度、順序、マスク、次状態の差を許容しない。旧出力保持検査と固定 modelBounds・高さ 720 px のソフトウェア PNG **8 組**も一致し、終了コード 0、`mismatches` 空を合格条件とする。実時間再生は採用する入力と物理履歴が変わるため、[描画の計時ログ](../runtime-core-performance/w3-quality.md)でこの比較を代替できない。

## 同条件での性能比較

- [Node 計測](../runtime-core-performance/w2-measure.md)は同一機・Node 24.19.0・Vite 6.4.2 で本人 2600、チャッピー 140 から各 20 件準備、80 件×2 回。通常 Core の中央値 / p95 / 最大は順に **17.124 / 25.835 / 43.573 ms**、**20.027 / 26.722 / 54.228 ms**。詳細計測は内訳の確認に限る。
- [隔離描画](../../../../../experiments/runtime-core-performance/player/README.md)は Electron 42.4.1、RTX 4070 SUPER、WebGL2、DPR 1、60 Hz、Native 1127×920、Browser 800×600。準備 2 秒後に本人 42 秒、チャッピー 10 秒の位置から最新入力を使う。同時は別窓で開始を揃え、他の重い計測と重ねない。下表は各窓で開始以上・終了未満に描画呼び出しの完了を観測した件数を秒数で割った fps。

| 条件 | 本人 | チャッピー |
|---|---:|---:|
| Native 単独 / 同時 各 10 秒 | 55.2 / 52.8 | 55.1 / 53.2 |
| Browser 単独 / 同時 各 10 秒 | 47.6 / 44.0 | 57.9 / 53.2 |
| Browser 同時 60 秒 | 49.63 | 56.08 |

[Stage 処理時間と完了間隔](../runtime-core-performance/w3-measure.md)の中央値・p95・最大、時間帯別の低下とメモリ推移も比較する。各条件 1 回の参考値。悪化時は同条件で再現性を確認する。[本人の実機診断](../runtime-core-performance/w3-live.md)の入力適用は Native 59.8、OBS 1 接続 52.7 fps、描画は 60.6、53.1 fps。隔離試験と別に扱い、GPU 提示、OBS 最終映像、Spout2 受信、長時間の安定性は今回未確認。

## 今回の照合

リポジトリ直下、Node 24.19.0 で **25 / 25 合格**（品質 12、Core 計測 4、Player 9）。

```powershell
node --test --test-reporter=spec experiments/runtime-core-performance/quality/compare.test.mjs experiments/runtime-core-performance/bench/measure.test.mjs experiments/runtime-core-performance/player/replay.test.mjs experiments/runtime-core-performance/player/core-source.test.mjs
```

`node --input-type=module` に読み取り専用の照合処理を渡し、Git 管理外の各 `local/` を確認した。ビルド・再描画・負荷計測は実施していない。

- [品質](../runtime-core-performance/w2-quality.md)の基準と採用版 `w2-*` の報告 4 本の SHA-256、実行バンドル、入力全体・frames・config を照合。`compare.mjs` の `differences` は 276 件で差なし。PNG 16 枚は報告のハッシュと一致し、8 組のバイト列も一致。
- `bench-GOZUKu` と `bench-3yZCl5` の集計ハッシュと品質側の共通条件が一致。通常 320 標本から上記 Core 統計を再計算して一致。
- [改善版の保存 ID](../runtime-core-performance/w3-player.md) 7 回・延べ 10 窓で計画、Core 変更 5 本の現行ソース、実行バンドル、入力・設定を照合。`report.mjs` で全 11,567 行のうち計測内 10,533 件を再集計し、保存値と一致。全窓で予定描画・コンパイル済み評価・両キャッシュのヒット増分は各窓の全行数と一致。一時コンパイル・一時インスタンス・公開 snapshot 生成の増分は 0。再開・再読込の成功を確認した。

## 独立レビュー

**合格（1 / 1）。** Review-Sylph が計画、合意事項、A の担当表、現行 Stage と比較・計測コードの依存を照合し、D の責務と配置変更時の確認箇所に差分がないことを確認した。高速化前の品質記録を維持し、性能は高速化済みの `b6f93390` を対照にする判断は妥当。

上記の軽量テストを再実行し 25 件すべて合格。保存報告 4 本のハッシュと入力条件を確認し、評価 276 件と PNG 8 組の一致を独立に検証した。通常 Core 320 標本と隔離描画 10 窓の計測内 10,533 件を再集計し、各統計、キャッシュの増分、再開・再読込の結果に相違はなかった。修正要求はない。今回の合格範囲は比較基準と担当境界の確定までで、再構成後の品質と性能は後続 Wave で確認する。
