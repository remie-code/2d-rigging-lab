# W1 C　身体別の演技候補と切替通知

[計画](../../orchestration/chappy-stage3d-wave-plan.md)とW0の[A](wave-0-a.md)・[C](wave-0-c.md)・[Cレビュー](../../reviews/chappy-stage3d/wave-0-c.md)に沿って、同一接続のまま親が通知した候補に切り替える。以下は `apps/soul/agent/` 起点。

## 変更

- `src/channel/channel-client.mjs` は版付きhello以後、v1の `server.capabilities` でより大きな `bodyRevision` と能力全量を受け取る。新版の空・不正なカタログは旧候補を失効させる。旧親の版なしhelloでは従来の2Dと音声を使い、版を送らない。親の `createControlChannelCapabilities` と通知の形を照合した。
- `src/mind/speech-sentence-playback.mjs` は判定時の身体版と定義を文ごとに固定し、`begin/play/end/cancel` に同じ版を付ける。切替前の選択、連続抑制、旧文の終了操作を新しい身体に適用しない。旧版の判定結果・定義・クリップ・応答は当時の記録として残す。`src/channel/cockpit-channel.mjs` は送信直前と応答時も接続・身体版を照合し、旧版の遅着を待機判定へ通知しない。
- `src/test-support/ws-double.mjs` と `src/channel/speech-motion-capabilities.test.mjs` でループバック接続を検証。片側限定・共通・後付け、空候補、版の逆行・重複、判定中とbegin/play待ちの切替、旧親、再接続を含む6件が合格した。

## 検証結果

Node v24.19.0 の `node --test`。対象302件合格。下記のファイル群は `.test.mjs` を省略。

| 対象 | 結果 |
|---|---|
| `src/channel/{speech-motion-capabilities,channel-client,neutral-channel}`、`src/cockpit/venue/neutral-venue`、`src/mind/{speech-failure-isolation,fire-orchestrator}`、`src/voice/speech-streamer`、`src/discord/discord-stream-player-discord-e` | 274/274 |
| `src/mind/speech-sentence-{motion,playback}` | 12/12。履歴保存の2件がサンドボックスでハードリンク作成時にEPERMとなり、通常権限で2ファイルを再実行 |
| `scripts/cockpit` の `--test-name-pattern="speech motion\|failed catalog\|createLazyChannel"` | 16/16 |

追加で `scripts/cockpit.test.mjs` 全体は139/140。未変更の3160行目が `record` 直後の `dir` を要求し、既存の `src/cockpit/startup/run-cockpit.mjs` は間に `roleId` を渡す。HEADでもこの差を確認し、記憶保存の検査は変更していない。補足のTypeScript単体検査（channel-client、ws-double）では既存のError.code、DuplexとSocket、verdict.errorに関する6診断が残り、HEADとの比較で追加診断なし。

親は模擬、判定は固定応答。実際の3D出力・VC、親での切替配信、視線と設定UIは未検証で、W2以降に扱う。
