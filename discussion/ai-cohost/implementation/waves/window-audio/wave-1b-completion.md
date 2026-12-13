# Wave 1B　共通の時間軸と音声の配送

第1巡の独立レビューで合格した。人と窓の音に同じ時刻の基準を付け、発話推論へ別々の WAV として送る。対象が切り替わった場合や、片方の準備で失敗した場合も、有効な音源は送信できる。履歴の区切りは、Codex が受理し、推論が成功した音源ごとに更新する。[体験と合意](../../../architecture/window-audio.md)・[実装計画](../../orchestration/window-audio-wave-plan.md)・[独立レビュー](../../reviews/window-audio/wave-1b-review.md)

## Wave 2 への引き継ぎ

- `createWindowAudioHistory({ sampleRate, channels, now?, timeOriginMs? })` に 1A の `sampleRate` と `channels` を渡す。`pushPcm({ pcm, endedAtMs })` に PCM16LE とパケット末尾の Unix ms を渡すと、履歴側で `performance.timeOrigin` を引き、人と同じ単調時計で位置を決める。各場では人と窓の両方に `CHAPPY_DIRECT_AUDIO_MAX_SECONDS` 由来の同じ `maxDurationMs` を指定する。窓取得の世代はパケットを受ける側で確認し、対象変更・終了・OFF で窓履歴を `reset()` または `configure({ enabled: false })` で破棄し、窓の lease を失効させる。場の終了と VC の退出・移動では両音源を失効させる。[窓音履歴](../../../../../apps/soul/agent/src/ears/window-audio-history.mjs)
- Fire は既存の `getDirectAudioInput(buffer)` と新しい `getWindowAudioInput(buffer)` を持つ。両者とも有効なら `{ source, isCurrent }`、取得できない場合は `{ source: null, reason }` を返す。`isCurrent()` は同じ場・取得世代かを同期的に確認する。窓が見つからなければ `target-missing`、窓の取得処理が失敗したら `capture-failed` を返す。窓だけ ON の場合も、既存の対応モデル判定と同じ条件で会話セッションに `ephemeral: true` を要求する。Codex アダプターは実効一時スレッドを確認してから送る。[発話推論](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)・[Codex 音声アダプター](../../../../../apps/soul/agent/src/mind/codex-audio-input.mjs)
- 窓のフック接続時は `llm.audio.input` と `llm.audio.outcome` に `source: "people" | "window"` が付く。同じ `fireId` で両音源の結果を受け取り、人の `seconds` と `speakerCount`、窓の `seconds` を表示できる。窓の入力に人数は含めない。従来の人のみの構成では `source` 省略のログ契約を使う。[Fire の音声入力](../../../../../apps/soul/agent/src/mind/fire-direct-audio.mjs)・[Wave 1C の表示契約](wave-1c-completion.md)

## 変更と検証

- 履歴は `ears/direct-audio-history.mjs` と `ears/window-audio-history.mjs`。発話と Codex は `mind/fire-direct-audio.mjs`、`mind/fire-orchestrator.mjs`、`mind/codex-session.mjs`、`mind/codex-audio-input.mjs`。試験は `ears/window-audio-history.test.mjs`、`mind/fire-window-audio.test.mjs`、`mind/codex-session.test.mjs`。
- 実装担当と独立レビュー担当が関連7ファイルを各262件実行し、全件成功。窓だけの入力、VC 話者の重なりと窓音の途中開始、実際に受けた無音と欠損の時刻差、保持上限と遅着、失敗時の再試行、準備中の切替、音源別の受理と確定、永続・不明なスレッドでの音声除外、一時ファイルの片付けを確認した。独立レビューでは合成ステレオ PCM の10 ms パケットを18,005個投入し、既定180秒での保持、推論開始後に届いたパケットの保持、対象世代の破棄も確認した。
- Wave 1A の単一・順序付き PCM ストリームを前提とし、窓 PCM の 44.1 kHz ステレオをそのまま WAV にする。届いたゼロ PCM は残し、パケットが欠けた時間は時刻の間隔で示す。180秒の窓音 WAV は約31.8 MB。合成 PCM・模擬 VC・模擬 Codex を使ったため、実 Codex でのこの形式の長区間受理、初出力時間、実機での場の切替と停止は Wave 2 で確認する。
