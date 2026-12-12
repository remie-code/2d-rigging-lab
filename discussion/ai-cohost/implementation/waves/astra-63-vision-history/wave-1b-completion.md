# Wave 1B　窓ごとの直前の画像

実装と独立レビューが完了した。2回目のレビューで合格。変更は Soul の `eyes` 配下の `vision-history.mjs`、`resident-capture.mjs`、`window-capture.mjs` と各テスト。[合意](../../../architecture/vision-history.md)・[実装計画](../../orchestration/astra-63-vision-history-wave-plan.md)・[独立レビュー](../../reviews/astra-63-vision-history/wave-1b-review.md)

## Wave 2 への引き継ぎ

- `createVisionHistory({ captureImpl: residentCapture.capture })` を構成する。開場ごとに固有のキーを使い、場・対象窓・設定の状態が決まった時点で `setSource(venueKey, title, { frameCount, intervalMs })` を呼ぶ。同一キーと同じ対象・設定の再適用では履歴を維持する。閉場、対象解除、接続解除時は `stop()` を呼ぶ。
- `capture(title)` は履歴の対象が有効でタイトルが一致する状態で呼ぶ。従来の成功フィールドと `frames` を返す。各要素は `jpegBase64`、`width`、`height`、`capturedAtMs`、`offsetMs` を持つ。順序は古い画像から発話用に撮った画像へ進み、最後の `offsetMs` は0。失敗は `{ error }`。履歴が無効な場合に既存の単発撮影が必要な経路では、従来の `residentCapture.capture(title)` を使う。
- `normalizeVisionHistorySettings` と既定値・上下限の定数を設定の正規化に使える。既定は3枚・500 ms。整数の1〜6枚、250〜5000 msを受理し、無効な値は項目ごとに既定へ戻す。1枚設定では定期撮影を止める。
- 発話確定時点で準備済みの画像から各目標時刻の半間隔内にある最近傍を採る。表示の相対時刻は実際の撮影時刻の差を使う。履歴は設定枚数・対象時間・総Base64文字数4 Miで制限し、窓の照合は PID と HWND を使う。
- 常駐ワーカーが使用可能で空いている場合に定期撮影を行う。発話時に重なった場合は、既存の単発経路をすぐ開始する。場や対象の切替では旧単発撮影をキャンセルする。送信済みの旧常駐撮影は完了または既存の2秒タイムアウトまでスロットを保持し、旧結果は破棄する。

## 検証

`node --test apps/soul/agent/src/eyes/*.test.mjs` は99件合格。対象の `git diff --check` も合格。実 PowerShell では存在しない隔離用の窓名が常駐・単発の両方で `notFound` を返した。実機で撮影に成功した場合の時刻・窓情報、OCRと同時に動作する場合の負荷、競合時の応答時間は Wave 2 で確認する。
