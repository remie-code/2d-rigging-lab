# Wave 1　2D の Spout2 送受信の独立レビュー

2026-12-18　ループ 1 / 5　**合格**。現行 Electron と WebGL2 が描いた r2242 の静止画を、名前を指定した別プロセスの Spout2 受信機で取得した。送受信の全画素が一致し、白黒の両背景で髪先まで確認できた。実 OBS の受信とライブ運用は未確認。

## 設計適合

[Wave 1 の条件](../../orchestration/player-3d-feasibility-plan.md)、[全体計画](../../orchestration/player-stage-roadmap.md)、[モデルの参照先](../../../architecture/player-feasibility-scope.md)、[Stage と出力の境界](../../../architecture/stage-and-runtime-boundaries.md)、[現行 Player の責務](../../../research/runtime-player-responsibilities.md)に照らして、[実験フォルダー](../../../../../experiments/player-2d-spout/)の追加 13 ファイルを確認した。

| 観点 | 確認結果 |
| --- | --- |
| 実モデルと描画 | `main.mjs` が `C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export` を現行ローダーで読み、revision 2242 を照合。`preload.mjs` は現行の `createStaticStageCanvasRenderer` を使い、描画直後の RGBA8 を読み出して上下を一度反転する。 |
| 受信の独立性 | `transport.mjs` と `native/probe.cpp` が送受信を別プロセスで実行。受信機には送信名、保存先、待ち時間を渡す。接続先の実名を確認し、D3D11 テクスチャを行ごとに読み出す。送信前のバイト列は受信機に渡さない。 |
| 既存環境の保護 | 実験名は `RiggingLab-W1-Remie2D`。実行ごとの独立した保存先と Electron プロファイルを使用。`out/` と `native/out/` の除外を確認。既存 Player の起動、UDP 49983 の使用、OBS 設定やモデルの変更は行っていない。 |
| ブラウザとローカル | [main の配送処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts#L384)と[休止制御](../../../../../apps/runtime-player/src/main/broadcast-source/local-preview-live-render-suspension.ts)を確認。ブラウザ接続が 1 件以上になるとローカル Stage のライブ値を消して配送を休止し、ブラウザへの配送は継続する。全切断後、既定 2 秒以内に再接続がなければ最新値で復帰する。既存 Stage Window の読み出しだけでは接続中の動きを保証できない。今回の独立描画には休止制御を接続していない。 |

## テスト適合と再現手順

Windows x64、Node.js 24.19.0。配信中は実行を避ける。依存関係と外部 SDK は[実験手順](../../../../../experiments/player-2d-spout/README.md)と[ネイティブの手順](../../../../../experiments/player-2d-spout/native/README.md)を参照。初回のみリポジトリ直下で `.\experiments\player-2d-spout\native\build.ps1` を実行する。独立レビューでは 3D 側も使用する既存の `native/out/probe.exe` を使い、再ビルドは省いた。

```powershell
node --test experiments/player-2d-spout/pixels.test.mjs
node experiments/player-2d-spout/native/smoke.mjs
node experiments/player-2d-spout/run.mjs probe
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts src/main/broadcast-source/local-preview-live-render-suspension.test.ts src/stage/browser-source/browser-source-stage-client.test.ts
```

- 画像処理は 2 件中 2 件合格。乗算済みの色とアルファの扱い、色差や欠落の検出を確認した。
- ネイティブのスモークテストは合格。異なる 3 × 2 の画像を 2 送信元から A → B → A と受信し、全バイトが期待値に一致した。既存名での送信、不在名での受信、不完全な入力はそれぞれ失敗した。
- 既存テストは休止制御 4 件、ブラウザクライアント 11 件の計 15 件が合格。ブラウザの稼働条件はコードと単体テストで確認した。
- サンドボックス内では Electron が終了コード 2147483651 で停止し、pnpm はリンク作成時に EPERM となった。通常の Windows 環境で両コマンドを再実行して成功した。

## 実測と目視

Git 管理外の実測先は、独立レビューが `experiments/player-2d-spout/out/probe-sP249z/`、実装担当が `experiments/player-2d-spout/out/probe-L3CO9B/`。各回の `render.json` に環境と診断、`report.json` に画素集計がある。

| 項目 | 独立レビューの結果 |
| --- | --- |
| 描画環境 | Electron 42.4.1、Chromium 148.0.7778.265、ANGLE / GeForce RTX 4070 SUPER / D3D11。WebGL2 の alpha と premultipliedAlpha が有効 |
| 受信 | 指定名と一致。1080 × 1920、DXGI 28、RGBA8、8,294,400 バイト。送信処理 11 回、受信 1 枚 |
| 画素 | 透明 1,614,381、半透明 19,740、不透明 439,479。RGB がアルファを超える画素 0。送受信の差は全 2,073,600 画素で RGBA 各 0 |
| SHA-256 | 両回の `stage.rgba` と `received.rgba` を別途 `Get-FileHash` で照合し、4 ファイルとも `1cdfec67ae2d482d8beb16a854a732827cd420b0ec0732179bb24af98371d4f2` |

`received-transparent.png`、`received-black.png`、`received-white.png` で全身の向きと輪郭を確認した。`received-black-hair-4x.png` と `received-white-hair-4x.png` では画面左の髪の細い束が先端まで残り、伝送で付いた縁や欠けは見られなかった。左上 (216, 1030) から 138 × 100 の範囲に半透明が 869 画素ある。5 種の PNG と RAW は送信前、独立受信、実装担当の受信の間でそれぞれバイト単位で一致した。

## 裁量、差分と残課題

- Wave 1 では標準姿勢を 1 度描き、同じ画像を繰り返し渡す方法を採用。送信処理は実装担当の 10 回と独立レビューの 11 回で異なる。いずれも SDK のカウンタが 0 のため同一テクスチャへの接続から 100 ms 以上経過後に取得した。フレーム更新や実効 FPS の根拠には使えない。モデルハッシュ欠落と左右のまつ毛のキー範囲への丸めは送信前の Stage の診断に残る。
- 名前指定の分離と同名拒否を確認した。SDK は新規登録時にアクティブな送信元を変更する。直前の選択を復元する処理があっても、その間に自動追従する別アプリが一時的に切り替わる可能性は残る。実際の Player 2 台による同時運用と復元の確実性は未検証。
- Wave 1 の修正要求はない。Wave 2 で通常描画との負荷差、更新ごとの遅延と乱れ、再起動時の復帰、複数送信元の分離を測る。実 OBS でのアルファ合成、ブラウザとの同時運用、Stage 切替の可否は今回の合格範囲に含めない。
