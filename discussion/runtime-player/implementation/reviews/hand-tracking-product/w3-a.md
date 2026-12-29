# W3 A　機器一覧、時計とプレビュー

独立レビュー第1回で [W3 計画](../../orchestration/hand-tracking-product-plan.md) の A に合格。[推定子](../../../../../apps/hand-tracking-native/README.md)の接続変更を [観測 v1](../../../architecture/hand-observation-v1.md) と親の [hand-native.ts](../../../../../apps/runtime-player/src/main/controllers/tracking/hand-native.ts)、[hand-run.ts](../../../../../apps/runtime-player/src/main/controllers/tracking/hand-run.ts) に照合した。本人の操作確認はこの判定に含まない。

## 設計適合

- 一覧は Media Foundation の登録情報のみを読み、シンボリックリンクと表示名を UTF-8 JSON 配列で返す。メディアソースを作らず、推定を開始しない。接続時は指定された機器と世代を使用する。
- 撮影時刻はコールバック受信時の Windows QPC を µs に変換する。親の process.hrtime.bigint() と時刻の原点が一致し、親は撮影から受信までの経過と送信時の ageUs を用いて古い観測を落とす。
- 観測は stdout、プレビューは stderr の別パイプ。初期 OFF、P で開始、p で停止、EOF で子を終了する。画像は開始後に受信したフレームから作り、同時に最大 1 件、最大 5 fps、320×180 の JPEG を連番とともに 128 KiB 以内の 1 行で送る。変換の前後に有効状態を検査する。親は明示要求、世代、鮮度、連番を確認し、OFF 時に待機中の画像を破棄する。
- 画像専用の書き込みスレッドは詰まっても観測を待たせない。停止時には同期書き込みのキャンセルを試みる。[W2](w2-a.md) の監視と子自身の終了期限を維持している。

## 独立検証

外部出力先の権限と W0 の参照版・依存アーカイブを確認後、専用の A/w3-review-1 で build-camera.cmd と build.cmd を実行した。既存の比較用・接続用ファイルは上書きしていない。

- test_live.py は 7/7、test_stream.py は 5/5 合格。プレビューを読み出さない状態での通常出力と終了、通常出力閉塞、親 EOF、取得停滞、模擬ドライバー固着、追跡・色順・最新優先と観測契約を含む。
- test_bridge.cjs は時計照合 5 回、機器を開かない一覧取得、合成画像での初期 OFF、開始・停止・再開、JPEG 寸法・連番・サイズと EOF 終了に合格。
- 追加で親の createHandNative().list() から独立ビルドの一覧を読み取った。合成子の stderr を閉じてからプレビューを要求しても、通常出力、OFF への切替、EOF 終了が成功した。機器情報と画像は保存していない。

## 裁量と残件

すでに書き込み中のプレビューは親で表示を抑止する。センサーからコールバックまでの時間は QPC の計測対象外。実機カメラと UDP は起動していない。実機での色・向き、初回接続と再起動、機器競合、抜き差しと解放、配信出力の確認は本人開始後に行う。
