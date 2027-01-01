# W2 C　Cockpitからの発話・閉口・話し直し

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W0の契約](wave-0-c.md)・[W1の版管理](wave-1-c.md)を前提に、演技候補が空でも試せる発話経路を用意した。以下は `apps/soul/agent/` 起点。

## 実行方法と観測範囲

`node scripts/verify-stage3d-speech.mjs stream normal`。引数は順に `stream` または `discord`、`normal`・`interrupt`・`kill`・`all` のいずれか。呼出元が隔離した親の `ws://127.0.0.1:<port>/channel?token=<token>` を標準入力へ1行だけ書いて閉じる。URLは引数や出力に含めない。標準出力はJSONL。成功時は末尾が `done` で終了コード0。

- `src/test-support/stage3d-speech.mjs` がローカルCockpitを開き、HTTPの `/api/stream/start` → `/api/fire` → FireOrchestrator → SpeechStreamer → 標準WebSocketを通す。入力・返答・演技判定は固定、音声は1文2400msの無音PCM。配信は模擬再生器、Discordは製品の `createDiscordStreamPlayer` に模擬接続・20ms単位の音声処理をつなぐ。外部サービスと実デバイスは使わない。
- `normal` は2文完走。`interrupt` は再生開始約1秒後にオーケストレータの `interrupt()` を直接呼ぶ。`kill` は同じ時点で `/api/kill` を有効化し、停止確認後に解除する。両者とも閉口要求の応答後600ms待って1文話し直す。`all` は同じ場でこの3種を順に行う。
- `start` に開始時刻 `epochMs` と母音・開度の `timeline`、各行に場と相対時刻 `atMs` を出す。`sentence` の `generation`・0始まりの `sectionIndex`・`playbackId` から `request/reply` の操作と受理、`player` の始終、`control/control-result` の操作結果、`fire` の完了・中断理由を追える。入力の `end` と再生器の `ended` は別の時点。

## 検証結果

Node v24.19.0、`node --test` で下記294件合格（末尾の `.test.mjs` を省略）。

- `scripts/verify-stage3d-speech`、`src/channel/{channel-client,neutral-channel,speech-motion-capabilities}`、`src/cli/{cli,ears-cli}`、`src/mind/{fire-diagnostics,fire-orchestrator,speech-failure-isolation}`、`src/voice/speech-streamer`、`src/discord/discord-stream-player-discord-e`、`src/cockpit/venue/neutral-venue`。
- 模擬親の空カタログで両場とも5世代・再生6文。文ごとの `open/append/end` 18件と中断・KILLの `mouth-open=0`（400ms）2件を受理。5母音と開度0区間、後続文の停止、新世代での再開を確認した。閉口拒否時は失敗終了。非ループバックURLは開始前に拒否し、失敗時もトークンを出力しなかった。
- 標準WebSocketでの接続時に、既存の `src/test-support/ws-{client,double}.mjs` の両方でGUID末尾の誤りを検出し、親と同じ値に修正した。`src/cockpit/cockpit-server.mjs` は旧不具合に関するコメントのみ整理。製品の発話処理は変更していない。

この試験で確認したのはCockpitから模擬親まで。実親・Unity描画の確認はEの証跡と分ける。マイクによる割り込み判定、実音・実VC・OBSはここでは未確認。
