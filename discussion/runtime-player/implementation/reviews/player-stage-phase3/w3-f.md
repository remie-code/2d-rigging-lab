# Wave 3 F　Browser Source の透明化と送信元の切替

[合意](../../../architecture/stage-phase3-decisions.md)・[実施計画](../../orchestration/player-stage-phase3-plan.md)・[配信枠の契約](w0-f.md)・[2Dの移行](w1-f.md)・[3Dの独立受信](w2-f.md)。

## 切替の順序

1. [Stageの起動](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)は `runtime: null` から始める。Browser が ON なら同じURLで空の配信を始め、Spout2 は ON の希望を保持して停止状態で待つ。OFF の Browser はサーバーも購読も起動しない。
2. [モデルの変更受付](../../../../../apps/runtime-player/src/main/stage/stage-model.ts)で、プロファイル保存や先行処理の終了を待つ前に [interrupt](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts) が [setRuntime(null)](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts) を呼ぶ。Browser の旧購読を同期的に失効させ、送信中の所有者を固定したまま停止を開始する。設定ファイルの ON/OFF は変更しない。
3. [送信元の切替](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.ts)では、2D は従来のヘルパーを停止し、3D は送信停止の応答と実名の不在を確認する。古い3Dが既に終了した場合も、Stage が子プロセスの終了を確認してから不在を調べる。別の送信者が先に名簿を取得していれば新しい送信を拒否し、プレビューは維持する。
4. 3D は初回に最新の枠を適用し、送信時は名簿の事前不在、開始応答、独立した実名・画素寸法・DXGI 28 の照合を通す。送信が OFF の間も枠をプレビューに反映する。[枠の変更](../../../../../apps/runtime-player/src/main/outputs/output-frame.ts)で候補と旧枠の両方が失敗したときは、再読込で確認するまで送信を保留する。2D に戻ると現選択の表示が確定した段階で Browser が再購読し、Stage から最新状態を取得する。

## Browser の空状態

[購読の切替](../../../../../apps/runtime-player/src/main/outputs/browser-runtime.ts)では3D中に配信枠だけを通す。[セッション](../../../../../apps/runtime-player/src/main/broadcast-source/browser-source-session.ts)はモデル・差分・調整・入力・構図・描画診断を同時に消す。旧モデルを中立姿勢に戻す通知を先行させない。[クライアント](../../../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-client.ts)は初回表示も再接続も WebSocket の現状再送から始める。以前の HTTP 初回取得では、モデル変更前の応答が遅れて初期表示に使われる余地があった。HTTP の提供経路は維持した。切断時は描画を消し、古い接続の通知を無視する。[表示部](../../../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-app.tsx)は描画中だけキャンバスを表示する。

## 独立レビュー

Gnome の bridge、browser、spout が製品、ftest、ctest が試験を担当。独立した Review-Sylph の freview が初回に、先の3Dが枠適用か送信許可を待っている間の再選択で旧送信が遅れて成立する可能性を指摘した。A が変更受付での即時遮断と停止結果の回収を追加した。[実際の OutputManager と模擬3Dの試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-three-d.integration.test.ts)は、初回枠の保留時には旧 ON を送らず、既発行の ON は OFF と子の終了を経てから2Dへ渡すことを確認。第1レビューはこの修正後に合格。

**第2レビューで最終合格。** freview が初回表示と再接続の最終コード、保存画像の向きとモデル、同一URLへの自動復帰を確認し、画像試験9件と下記の両検算を独立に実行した。OFF 維持は CPU 試験の内容、同じビルドの `w3-mg24Rc` の起動・再起動時の停止、両試験の保存設定 `enabled: false` を照合した。OFF 中の全フレームを連続監視した証跡はない。

## Aとの実機試験

A の ipc が [Stage の試験](../../../../../experiments/player-stage-phase3/stage/w3.mjs)から [F の判定](../../../../../experiments/player-stage-phase3/frame/w3/verify-outputs.mjs)を実行。隔離ビルド `player-ndlaks`、記録は `experiments/player-stage-phase3/stage/local/w3-xcDDtY` と `experiments/player-stage-phase3/frame/receiver/local/run-GROpMI`。2D は書き出し版2242の試験用コピー。追跡入力を使わず、両出力 OFF で2Dを選び、Control で Browser と Spout2 を開始して3Dへ、同じ2Dへ戻して両方を停止した。各画像は1080×1920。全行程37.123秒で Player の終了も記録した。

| Browser の取得時点 | 透明画素 | 中間α | 不透明画素 | そのページの WebSocket |
|---|---:|---:|---:|---|
| 元タブの2D | 1,614,381 | 19,740 | 439,479 | 1接続 |
| 元タブの3D切替後 | 2,073,600 | 0 | 0 | 同じ接続 |
| 3D中に新規タブ | 2,073,600 | 0 | 0 | 初回から空 |
| 新規タブを再読込 | 2,073,600 | 0 | 0 | 初回から空 |
| 同タブを意図的に切断し自動再接続 | 2,073,600 | 0 | 0 | 再接続でも空 |
| 元タブの2D復帰 | 1,614,381 | 19,740 | 439,479 | 1接続を維持 |

元のタブはURL不変、最初のページ読込1回、切断0回。復帰した2Dの識別子と構図は元どおりで、Browser 画像の RGBA の SHA-256 も前後で一致。Spout2 は開始前と停止後に不在を確認し、同じ試験名・寸法・DXGI 28 で独立に3枚を受信した。2D は前後とも `93b527f5…`、3D は `60366ede…`。3Dには透明1,000,571画素、中間α5,402画素、不透明1,067,627画素があり、Browser だけが透明になった。[乗算後の色とαの正規化した絶対差](../../../../../experiments/player-stage-phase3/frame/w3/evidence.mjs)は2Dの Browser と Spout2 が前後とも 0.0000005574、Browser の2Dと Spout2 の3Dは 0.41155 だった。判定値、隔離の条件、再実行手順は[試験メモ](../../../../../experiments/player-stage-phase3/frame/w3/README.md)に記載した。

初回 `w3-8EMe5g` は2Dの初回ブラウザ画像取得を待ってタイムアウトした。ブラウザ側の診断が不足していたため原因は未特定。接続・描画診断を追加し、Playwright の Chromium 本体をヘッドレスで使い、D3D11 を指定して再試行した。通常の OBS、送信名簿、利用中の設定や UDP 49983 は使っていない。旧版のページを開き続けている場合の初回再読込については[Wave 1](w1-f.md)を参照。

## 試験の再確認

Player 全体の型検査、出力・Browser 関連の24ファイル194件、受信と画像判定の9件が合格。[起動時に空の Browser を実際に開く試験と OFF 維持の試験](../../../../../apps/runtime-player/src/main/outputs/browser-runtime.test.ts)、[モデル切替・復旧](../../../../../apps/runtime-player/src/main/outputs/output-runtime.test.ts)、[送信側の競合・解放](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.test.ts)を含む。保存した画像と台帳は次のコマンドで再検算した。

```powershell
node experiments/player-stage-phase3/frame/w3/recheck.mjs w3-xcDDtY
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-GROpMI
```

実機の受信は切替後の単発画像。切替途中の全フレーム、空白の時間、同じ受信プロセスの自動復帰、強制終了と別 Stage への影響、SDK の名簿満杯・登録失敗の扱いは Wave 4 に渡す。実 OBS との合成や普段の配信環境での確認は今回の判定に含めない。
