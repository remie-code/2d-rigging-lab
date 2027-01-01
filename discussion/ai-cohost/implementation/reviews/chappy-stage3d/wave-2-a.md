# W2 A　自律入力とモデル選択の独立レビュー

2027-01-01　**第2回で承認。修正依頼は解消。** [変更記録](../../waves/chappy-stage3d/wave-2-a.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)と W0 の [親](../../waves/chappy-stage3d/wave-0-a.md)・[Unity](../../waves/chappy-stage3d/wave-0-b.md)・[Cockpit](../../waves/chappy-stage3d/wave-0-c.md) に照らした。

**第1回の指摘と再確認**　同じ3D身体へループバック WebSocket を2本接続し、新接続から発話を開始した。旧接続の遅れた `speechStream.open` で発話IDが旧側に戻り、新接続の append は受理されても口形が進まなかった。旧接続の `intent.speech` でも新しいストリームが消えた。修正後に同じ手順で、両要求の拒否と、新接続のIDを維持したまま時刻が0から120 msへ進むことを確認した。`channel-body.integration.test.ts` では旧側の中断、end、切断を挟んでも新側の5母音と閉口が完了した。

**合算確認**

- `stage-channel.ts` と `channel-body.ts` は身体別の広告と再生に同じ候補を使う。選択前の接続、全量更新、旧版の拒否、版を省略した従来2Dの初回接続を確認した。演技は文ごとに一度だけ発火し、同一フレーム内の取消と通常終了後の取消も順番に届く。中断時は母音の和と開度を保って口を閉じる。
- `autonomous-three-d.ts`、入力の組み立て、Stage と選択画面を照合した。非対応の子からの再試行、遅延中の交代・終了、タイマーの単独稼働と解放、追跡経路の独立、再起動時の構図復元を確認。自律では activate 完了と初回フレームの送信受付後に出力を開始する。Unity の受領応答は非同期。模擬 Spout2 で送信名と既定外サイズを維持した。

**独立再試験**　`apps/runtime-player` で変更記録の Vitest 2群をまとめて通常権限で実行し、24ファイル426件合格。`tsc --noEmit -p tsconfig.json` も合格。実際の WebSocket と Soul クライアントを使用し、判定は固定、Unity 応答と出力先は模擬。実機描画・音声・OBS 受信は E の確認と区別する。基本待機は Unity に任せ、文脈別待機と視線は W4、身体交換中の音声維持と障害復帰は W6 に残る。
