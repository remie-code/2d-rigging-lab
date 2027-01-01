# W0 C　独立レビュー第1回

2027-01-01　**承認。W0の修正依頼なし。** [Cの記録](../../waves/chappy-stage3d/wave-0-c.md)を[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)、[制作・運用の合意](../../../architecture/stage3d-neutral-gaze.md)、同波の[A](../../waves/chappy-stage3d/wave-0-a.md)・[B](../../waves/chappy-stage3d/wave-0-b.md)と照合した。

- `apps/soul/agent/src/` の `cockpit/startup/run-cockpit.mjs`、`mind/speech-sentence-*.mjs`、`channel/cockpit-channel.mjs` で、身体あり・ElevenLabsの選択条件、未制作の組の除外、再生開始後の要求、連続抑制、受理時の通知先を確認。Aと身体版・全量更新・旧版失効が整合する。
- `discord/venue-player-slot.mjs`、`voice/speech-streamer.mjs`、`mind/fire-orchestrator.mjs` と関連試験で、場別の再生先、母音・開度、割り込み・KILL時の閉口、後続文の合成失敗の扱いを照合。切替時の口形継続と演技の解除はA・Bの契約と両立する。
- `cockpit/cockpit-server.mjs`、`eyes/visual-observation.mjs`、`visual-intuition/detector.mjs` と設定・観測試験で、場と窓の寿命、100msごとの16×9区画を確認。観測を共有し思考と視線を分ける方針、旧通知・窓差替え・設定4通りの回帰観点は妥当。座標と注視優先順はA・B、有効期間1〜1000msと初期値300msはAと一致する。

文書とソースの静的照合のみ。試験実行・実機・VC・描画は未確認。裁量として、旧親の版なしhelloに新Soulを接続する場合は、従来の2D演技と音声を維持し視線を送らないことをW1の旧hello試験で明示するよう推奨する。視線設定の初期値・API名はCの予定どおりW6で扱う。
