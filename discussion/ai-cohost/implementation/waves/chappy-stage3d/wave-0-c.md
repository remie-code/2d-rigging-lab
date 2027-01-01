# W0 C　Cockpitの演技選択・音声・視線

[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)と[制作・運用の合意](../../../architecture/stage3d-neutral-gaze.md)に沿い、配信・Discordで会話を維持したまま身体を切り替えるための境界を記録した。W0は文書のみ。以下のパスは `apps/soul/agent/` 起点。

## 現行経路の照合結果

- `scripts/cockpit.mjs` → `src/cockpit/startup/run-cockpit.mjs` の `acquireAcceptedFireResources` が発話ごとにセッション、音声エンジン、再生先を固定する。配信は手元、Discordは `src/discord/venue-player-slot.mjs` のVC用再生器。身体あり・ElevenLabsで文単位の演技を有効にする。身体なしは音声のみ、身体ありのAivisは口形を維持する。
- `src/channel/channel-client.mjs` が接続時の `server.hello.payload.speechMotions` を一度読む。`src/mind/speech-sentence-motion.mjs` は確定文、直近の会話、同じ返答の先行文から演技と注視先を独立に判定する。既知の演技で画面共有中、候補に `game` がある場合のみ `unknown` を `game` で補う。`none`・未制作の組は再生しない。
- `src/mind/fire-orchestrator.mjs` → `speech-sentence-delivery.mjs` → `speech-sentence-playback.mjs`。判定は先行し、再生器の `started` 後、現行の発話世代・文番号で `intent.motion` の `begin` 受理後に `play` を送る。通常終了は `end`、中断は `cancel`。同世代の直前の文と同じ受理済みの組は連続再生を抑える。`src/channel/cockpit-channel.mjs` は `play` 受理時だけ送信時から購読中の場へ通知し、`src/cockpit/venue/neutral-venue.mjs` が待機判定の材料に加える。受理だけでは描画を確認できない。
- `src/voice/speech-streamer.mjs` は文の `playbackId` を `intent.speechStream` の `utteranceId` に使う。`open` 受理後に再生器を開き、音声書込に先行して `append` で `{timeMs,vowel,s}`（時刻・母音・開度）を送り、`end` で入力を終える。再生中の割り込み・KILLでは再生器を止め、`intent.set` で `mouth-open=0`（400ms）を送る。後続文の先行合成失敗だけで先行文を打ち切らない。
- `src/cockpit/cockpit-server.mjs` の `syncVisualIntuition` は開場中（DiscordはVC参加中）かつ場別の思考設定がONのときに選択窓を観測する。既存の `/api/visual-intuition` と `visualIntuitionRevision` は思考用で、両場とも未設定時ON。`src/eyes/visual-observation.mjs` の100msごとの320×180グレー画像から `src/visual-intuition/detector.mjs` が16×9区画の変化を算出する。現行は身体への視線通知なし。

## W1以降の契約

- 親が現在の身体で再生できる組だけを `speechMotions`（`performances`、`attentionTargets`、`pairs`、任意の `definitionArchive`）に載せる。演技のID・意味を共有し、Soulは組のIDを指定する。身体別のクリップ選択は親が担う。初回は `server.hello.payload`、以後は `server.capabilities` で接続内単調増加整数 `bodyRevision` と能力全量を通知する。未選択・切替中は新版の `{performances:{},attentionTargets:{},pairs:[]}` で判定・再生を止め、準備完了時に再度版を進める。
- 接続と身体版を判定開始時に固定し、`intent.motion` の全操作に `bodyRevision` を付ける。更新時は旧判定・連続抑制・旧視線を破棄し、遅着した旧版の `accepted` を待機材料に加えない。親も旧版を拒否する。版なしの旧クライアントの演技は初回helloの版に限り、更新後は再接続まで失効する。判定時の定義と履歴、会話セッション、音声経路は保持する。
- 思考と視線を場別に独立して保存し、各設定の版も分ける。視線設定は2D・3D共通。両方OFFならこの観測を止め、どちらかがONなら同じ窓を一度だけ観測する。区画変化から思考確定前に分岐し、視線だけのときは思考・発話・追加のLLM呼び出しを起こさない。思考だけなら視線を送らない。
- `intent.gaze` は `{op:"set",bodyRevision,generation,seq,x,y,strength,ttlMs}` または `{op:"clear",bodyRevision,generation,seq}`。観測世代 `generation` は発話世代と独立し、`seq` は世代内で単調増加する。画面左上原点の座標と強さは各0〜1。受信からの有効期間は整数1〜1000ms、初期運用は300ms。画像・窓名は送らない。窓変更・消失、場の終了、視線OFFで解除し、旧世代・逆順・期限切れの反射を復活させない。`intent.neutral` の `attention/focus/participation` は維持し、画面以外への注視と演技の明示注視を優先する。

## 回帰確認の予定

既存テストはソース照合のみ。以下は追加・再確認する条件で、製品動作・実機とも未検証。

| Wave | 既存テストの照合先 | 確認すること |
|---|---|---|
| W1・W6 | `scripts/cockpit.test.mjs`、`src/mind/speech-sentence-{motion,playback}.test.mjs`、`src/cockpit/venue/neutral-venue.test.mjs` | 片側限定・両対応・同ID後付け、空候補、旧hello、判定中・受理待ちの切替、再接続後の候補と通知、履歴維持 |
| W2・W8 | `src/voice/speech-streamer.test.mjs`、`src/mind/{fire-orchestrator,speech-failure-isolation}.test.mjs`、`src/discord/discord-stream-player-discord-e.test.mjs` | 配信・Discordで母音と開度、割り込み・KILL・合成失敗時の閉口と演技解除、旧文の遅着、次の発話。模擬再生と実際の3D描画・VCを区別 |
| W4・W6 | `src/eyes/visual-observation.test.mjs`、`src/visual-intuition/visual-experience.test.mjs`、`src/cockpit/{visual-intuition-settings,cockpit-ui-visual-intuition}.test.mjs` | 両場・両身体で設定4通り、単独待機、窓消失・同名差替え、注視競合・失効、保存失敗・遅着・再起動。視線の初期設定値と設定API名はW6で確定 |
