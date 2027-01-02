# 声の直観：受け渡す形

[計画](../../orchestration/auditory-intuition-wave-plan.md)のWave 1で、A〜Eが共通の前提にする形。パスは `apps/soul/agent/src/` から。足りないと分かったら黙って変えず、報告に書く。

## 共通

- 時刻 `atMs` は `nowImpl()` の壁時計。`tMs`・`startMs`・`endMs` は耳の音の時計。混ぜない。
- 感度 `level` は `"off" | "low" | "standard" | "high"`。線は 2.5 / 2.0 / 1.5。数値への変換はAだけが持つ。
- 名前は `voice`。配信者・マイク・配信専用と読める名前や文面にしない。
- ログと診断に、言葉・窓名・画像・例外の文面を入れない。

## A　気づく耳　`ears/voice-intuition/`、`ears/ear-pipeline.mjs`

`createVoiceNoticer({ speakerId, getLevel, store, onMark, onWords, onStatus, nowImpl })` を `voice-noticer.mjs` に置く。

- `frame(int16, { tMs, speaking })`、`utterance({ startMs, endMs, outcome, text?, seq?, reason? })`、`cancelSpeech({ tMs })`、`reset()`、`dispose()`。
- `outcome` は `"heard" | "discarded" | "lost"`。空・失敗・あふれ・短すぎは `lost`、咳の判定で落ちたら `discarded`（`reason: "cough"`）。
- `onMark({ id, speakerId, atMs, tMs, strength })`。`onWords({ id, outcome, text, seq, reason })` は印ごとに必ず一度。文字がなければ `text: null`。
- `onStatus({ state: "learning" | "ready" })`。
- `store` は `{ load(speakerId), save(speakerId, data) }`。ファイル版 `createUsualVoiceStore({ dir })` を `usual-voice-store.mjs` に置く。保存するのは大きさと高さの分布だけ。
- 耳は `createEarPipeline({ voice: { speakerId, getLevel, store, onMark, onWords, onStatus } })` で受ける。無ければ今と完全に同じ。ElevenLabsでは作らない。
- `getLevel()` が `off` の間は測らず、覚えず、印も出さない。

## B　考える機会　`cockpit/voice-experience.mjs`、`cockpit/visual-thinking.mjs`

`createVoiceExperience({ nowImpl, setTimeoutImpl, clearTimeoutImpl, holdScreen, onReady, onReset, onEvent })`。

- `mark(mark)`、`words(words)`、`formingSince()`、`peek()`、`take()`、`cancel()`。
- `holdScreen()` はCの `hold()`。印の瞬間に一度呼び、手放すときに必ず `release()` する。
- 準備ができるのは、印から2秒たち、かつその一言の `words` が届いたとき。形成中・保留中の次の印は同じ経験に含め、起点は最初のまま。
- 起点から30秒で失効。`lost` なら静かに捨てる。`discarded` は、文字が咳の化けやすい言葉でなければ生かす。化けやすい言葉なら、同じ経験に `heard` の印があるときだけ生かす。
- `peek()` / `take()` は次のVoiceSnapshotを返す。

```js
{ speakerId, atMs, readyAtMs, text, seq,      // seq は捨てられた一言なら null
  screen: { frames, isCurrent, title? } | null, // frames は古い順。先頭がその瞬間、最後が今
  isCurrent: () => boolean }                    // 画面の失効では false にしない
```

`createVisualThinking` に `voice` と `voiceObserving` を足す。無ければ今と完全に同じ。

- 起動は、目か耳のどちらかが準備でき、もう片方がその準備より前に始まっていないとき。始まっていれば、終わるか失効するまで待つ。両方あれば一緒に取り出す。
- `fire({ cause, intuition?, voice?, intuitionOnly: true, canSpeakForIntuition })`。耳だけなら `cause.type` は `"voice-intuition"`。
- `merge` は準備のできているものを乗せる。通常の返事が先なら、形成中の声の経験も使い切る（その一言の文字が届いていれば乗せ、なければ捨てる）。

## C　その瞬間の画面　`eyes/visual-observation.mjs`、`visual-intuition/visual-experience.mjs`

- `setModes({ thinking, gaze, voice })`。`voice` は省略すると `false`。
- `visualExperience.hold()` → `{ peek(): { frames, isCurrent } | null, release() }`。呼んだ時点で既に撮れている最新の新しい画像が起点。`peek()` の最後は今の画像。同じ画像なら1枚。画像がなければ `peek()` は `null`。
- `frames` の形は既存と同じ（`tick, jpegBase64, width, height, capturedAtMs, offsetMs`）。
- `visualExperience.formingSince()` → 形成中の画面の経験が始まった `atMs`、なければ `null`。
- `thinking` の入切で、声が持つ画像を消さない。窓の切り替え・停止では必ず失効させる。`voice` だけが真なら、観測するが直感は作らない。

## D　本人への渡し方　`mind/visual-intuition-input.mjs`、`mind/fire-orchestrator.mjs`

`fire({ intuition?, voice?, intuitionOnly?, canSpeakForIntuition? })` を受ける。`voice` はBのVoiceSnapshot。

- 渡すのは、気になった一言、その先の言葉、その瞬間と今の画面。その先の言葉は通常の増分で届くので繰り返さない。一言が増分に入らないときだけ補う。
- 声が大きかった、驚いた、などの響きは書かない。目と耳の因果も書かない。順番は書いてよい。
- 目と耳の画像は古い順に並べ、同じ `capturedAtMs` は1枚にする。どれがどの瞬間かを示す。
- 画面がない・失効した場合も、声が有効なら画像なしで続ける。画面の直感だけのときの動きは今と同じ。
- 声だけで考えたときも、話す・黙るは本人が選ぶ。`canSpeakForIntuition` が偽なら声に出さない。

## E　設定と画面　`cockpit/cockpit-settings-store.mjs`、`cockpit/http/`、`cockpit/ui/`、`cockpit/view-logic/`、`cockpit/cockpit-server.mjs` の設定部分だけ

- 保存 `getVoiceIntuitionSettings()` → `{ stream: level, discord: level }`、`setVoiceIntuitionLevel(venue, level)` → `boolean`。既定と不正値は `standard`。
- `GET/POST /api/voice-intuition`（`{ venue, level }`）→ `{ voiceIntuition, voiceIntuitionRevision }`。
- 状態 `voiceIntuition`、`voiceIntuitionRevision`、`voiceIntuitionStatus: { state: "idle" | "learning" | "ready", connected: boolean }`。Wave 1では `{ state: "idle", connected: false }` を置くだけ。
- SSE `voiceIntuition`。`kind` は `marked`（`strength`）、`words`（`outcome`）、`ready`、`joined`、`thinking`、`completed`（`fired`、`reason`）、`expired`、`dropped`。`venue` と `atMs` を持つ。ログにだけ出す。
- 画面は計画の「設定画面」のとおり。`connected` が偽の間は、説明の代わりに「今は気づいた記録だけを取ります。」と出す。

## 触ってよい場所

自分の節の見出しにあるファイルとそのテストだけ。ほかの担当が同じ作業ツリーで同時に動いている。コミット、ブランチの切り替え、依存の追加、整形だけの変更はしない。操縦席や実機の録音は起動しない。
