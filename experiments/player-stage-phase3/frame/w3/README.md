# Wave 3　Browser の透明化と Spout2 の同名復帰

[Stage 担当の統合試験](../../stage/w3.mjs) から [verifyOutputs](verify-outputs.mjs) を呼ぶ。Windows x64、Node 24、Playwright Chromium、[独立受信機と Wave 3 専用の隔離ヘルパー](../receiver/README.md) を使用。実機操作は Stage 担当が専用 GPU 枠で一括して行う。通常の名簿、ユーザー設定、OBS、追跡機器には接続しない。

## 起動と検算

リポジトリ直下から実行する。1 行目は合成画像だけで検査する。2 行目は実機操作を含むため、Stage 担当が照合した隔離ビルドのフォルダー名に替えて実行する。3 行目と 4 行目は CPU だけで保存済みの記録を再検査する。引数にはそれぞれ Stage の実行先名と `outputs-begin.receiver` の値を使う。

```powershell
node --test experiments/player-stage-phase3/frame/w3/evidence.test.mjs experiments/player-stage-phase3/frame/receiver/check.test.mjs
node experiments/player-stage-phase3/stage/w3.mjs player-XXXXXX --outputs
node experiments/player-stage-phase3/frame/w3/recheck.mjs w3-XXXXXX
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-XXXXXX
```

`stage/local/w3-*/events.jsonl` に判定時刻、選択、送信と接続の状態、画像のハッシュ・集計を記録する。URL とトークンは照合時だけ使い、イベントには含めない。Player が作成する専用スロットと認証設定は隔離先に留める。画像は `frame/receiver/local/run-*/` に格納し、Git には追加しない。

## 合格条件

1. 初期状態は追跡なし、2D 選択済み、両出力 OFF。送信名にはテスト専用 UUID を使う。独立照会と受信タイムアウトで不在を確認する。Control の Overview で Browser、Spout2 の順に開始し、出力寸法と同じビューポートの隔離 Chromium で 2D を取得する。
2. Control で 3D を選択する。切替確定時の元のタブ、新規タブ、その再読込、同タブの WebSocket を閉じて自動再接続した後の 4 回で透明を確認する。テスト用の監視コードはソケットを観測し、2 枚目のタブで一度だけ切断する。サーバーの応答と再接続は製品経路を使う。空のモデルと入力、画面の非表示、背景を除いたページ全体の PNG の全画素 α=0 を要求する。各時点で同じ公開 URL と枠を確認する。
3. 元のタブを残して同じ 2D に戻す。追加のナビゲーションと再接続をせず、同じ ID、構図、表示状態と実画像が戻ることを確認する。Spout2 は切替前、3D、復帰後にそれぞれ単発で独立受信し、実名、画素寸法、DXGI 28 と α 分布を検査する。最後に両方を停止し送信名の不在を再確認する。
4. [画像比較](evidence.mjs) は同じ大きさの 2D Browser 画像と Spout2 画像を比較する。画素ごとの乗算済み RGB と α の絶対差を全画面で合計し、各画素の大きい方の α の合計の 4 倍で割る。透明余白が大きくても差が薄まらない。今回の静止構図での判定値を 0.05 未満とし、同時期の 2D との差が 3D との差よりも小さいことを要求する。

検算は保存された画像とイベントの整合を確認する。実 OBS での合成、切替途中の全フレーム、空白時間、負荷、fps は対象外。
