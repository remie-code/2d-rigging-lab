# Wave 2 D　2D の評価と描画

[Wave 1 の接続契約](w1-a.md)に沿い、[Wave 0 の比較基準](w0-d.md)を維持する。従来のプレビューと Browser は同じ描画入口を使い続ける。

## 2D の処理を辿る

- [プレビュー](../../../../../apps/runtime-player/src/stage/stage-window-app.tsx)と [Browser](../../../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts) が [createStaticStageCanvasRenderer](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts) を呼ぶ。描画先ごとにモデルインスタンスと評価キャッシュを持ち、交換・クリア・破棄で状態を解放する。ライブ値は [共通の照合処理](../../../../../apps/runtime-player/src/shared/stage-live-parameter-frame-match.ts) でモデルと読込時刻を確認してから適用する。
- `stage/runtime-evaluation/` を [runtimes/two-d/evaluation/](../../../../../apps/runtime-player/src/runtimes/two-d/evaluation/) に、`stage/stage-renderer/` を [runtimes/two-d/renderer/](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/) に移した。テスト込みで計 24 ファイル。[評価と描画の接続](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/evaluated-runtime-export-stage-scene.ts)で姿勢と物理を評価してシーンを作る。モデルの読込、本人入力と演技からのパラメータ化、構図の保存、送信先の管理はそれぞれの担当に残した。
- [Browser 開発用配信](../../../../../apps/runtime-player/src/main/broadcast-source/browser-source-stage-client-assets.ts)は移動先 2 ディレクトリ直下の通常のモジュール名だけを追加し、旧 2 経路の許可を外した。開発用の import と CSS 参照を書き換える。実験用の [品質・性能計測](../../../../../experiments/runtime-core-performance/)と [Spout2 試作](../../../../../experiments/player-2d-spout/) の参照も製品と同じ移動先に揃えた。

## 出力担当との接続

E の専用描画先から使うため、次の 4 点を追加した。従来のプレビューと Browser はいずれも指定せず、従来通り表示領域と画面倍率からサイズを決める。

| API | 動作 |
|---|---|
| `fixedCanvasSize` | 正の整数で指定した幅と高さを使用する。画面倍率 175% でも 1080×1920 ピクセルを維持できるようにした。 |
| `onFrameRendered` | 描画時間の計測後、同じタスク内に一度呼ぶ。初回とクリア時の透明描画も含む。画素の読出し、送信、例外処理は出力側で行う。 |
| `onScheduledRenderError` | 予約した評価・描画が失敗したとき、透明クリアの前に元の例外を一度だけ同期通知する。 |
| `requestRender()` | 送信再開などで現在の姿勢を再描画できる。予約済みの描画に合流し、保留中のライブ値がなければ物理を進めない。破棄後は無効。 |

## 実装担当の検証

`apps/runtime-player` で型検査成功、Vitest は 22 ファイル 113 件成功。交換・破棄後の旧入力、描画通知、固定寸法、再描画の合流と姿勢の保持、開発用の配信許可範囲を検査した。

```powershell
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 src/runtimes/two-d/ src/stage/ src/main/broadcast-source/browser-source-stage-client-assets.test.ts src/main/dynamics-tuning-profiles/dynamics-tuning-profile-store.test.ts src/runtime-player-boundary.test.ts
```

リポジトリ直下の Node テストは 35 件成功。別に `node -` で TypeScript の構文木を使い、実験用 6 ファイルの相対 import 23 件と移動した名前付き export 12 件の接続を確認した。

```powershell
node --test --test-reporter=spec experiments/runtime-core-performance/quality/compare.test.mjs experiments/runtime-core-performance/bench/measure.test.mjs experiments/runtime-core-performance/player/replay.test.mjs experiments/runtime-core-performance/player/core-source.test.mjs experiments/player-2d-spout/bench.test.mjs experiments/player-2d-spout/isolated.test.mjs experiments/player-2d-spout/pixels.test.mjs
```

描画器の試験には代替の WebGL を使った。実モデルでの評価 276 件と画像 8 組の再比較、GPU での描画性能、Spout2 の受信、本人の配信環境での動作はこの Wave の D 判定に含めない。

## 独立レビュー（初回）

**初回の変更範囲は合格。** Review-Sylph が `b6f93390` と移動先 24 ファイルを比較した。うち 22 ファイルは import 以外に差分がなく、残りは描画器とその試験。Wave 1 で共有化したライブ値の照合も維持されている。

- 固定寸法と通常時の画面倍率追従、同期通知、静止画を再評価しない再描画、ライブ値との集約、交換・破棄時の予約解除を確認した。Browser 開発用配信は新配置を許可し、旧経路とテストファイルを拒否した。
- 実験 6 本の相対 import 23 件と名前付き export 延べ 12 件を照合した。性能計測の資料リンクも移動先を指している。Spout2 試作 README のリンク更新は E が担当する。
- 上記の Vitest 113 件と Node 35 件を独立に再実行し、すべて成功した。型検査の初回に B の編集中の試験で `writeExport` 未定義を検出し、B が定義を追加した後の再実行で成功した。D の修正要求はない。

## 描画失敗の通知と独立レビュー（2 回目）

**Wave 2 D 合格（2 / 2）。** E のレビューで、予約描画が失敗すると描画器だけがエラーを記録して透明クリアを行い、送信側が停止を判断できないことが分かった。`onScheduledRenderError` を追加し、[Spout2 の描画先](../../../../../apps/runtime-player/src/outputs/spout2/spout2-renderer.ts)が失敗を受け取って送信を抑止できるようにした。

実装担当と独立レビュー担当がそれぞれ `apps/runtime-player` で上記の型検査と次の試験を通した。4 ファイル 33 件成功。初回の試験と重複し、新規は [描画器の 4 件](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.frame-pacing.test.ts)。通知順序、通知中に破棄された場合の再描画抑止、通知先が未指定または例外を投げたときのクリア継続を検証した。独立レビューでは E の停止フラグへの接続までを確認した。実際の送信停止は出力側で検証する。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --maxWorkers=3 --minWorkers=1 src/runtimes/two-d/renderer/static-stage-canvas-renderer
```
