# Wave 1B　Codex の音声入力

2026-12-12。**合格。実装と独立レビューは2巡。** 別コンテキストの Gnome が実装と実機試験、Review-Sylph が差分照合と独立再試験を担当した。

[合意](../../../architecture/direct-audio.md)・[事前確認](../../../experiments/direct-audio-probe-2026-12.md)・[実装計画](../../orchestration/direct-audio-wave-plan.md)・[独立レビュー](../../reviews/direct-audio/wave-1b-review.md)

## 自動試験

最終差分は `apps/soul/agent/src/mind/` の `brains.mjs`、`codex-session.mjs` と各テストの計4ファイル。対象のアダプター・レジストリ・従来の Claude の試験は実装担当、独立レビューとも **119/119 件合格**、`git diff --check` も成功した。模擬 App Server への入力で永続・一時・不明なスレッド、再接続後の実効状態の再確認、送信前の無効化、失敗・中断時の二重実行防止とファイルの片付けを確認した。

第1巡の mind 全体は双方とも 821/824 件。環境のハードリンク拒否 `EPERM` で失敗した既存 recorder の2ファイルはホスト再試験で13/13件合格した。全体回帰は統合後の Wave 2 で行う。ローカル証跡は `tmp/chappy-audio-latency-1212/` の `wave-1b-adapter-tests.log`、`wave-1b-targeted.log`、`wave-1b-recorder-host-retry.log`。

## Wave 2 の接続

- `supportsDirectAudioForBrain(effectiveBrainId)` は `codex-63-astra` に対応する。`ask(content, { audioClips, isAudioInputCurrent, ... })` に `audioClips: [{ label, wav }]` を渡すと、既存のテキスト・画像に続き、配列の順でラベル、ローカル WAV が並ぶ。音声は `Uint8Array` の PCM16 WAV。取得側の `{ speakerId, startMs, endMs, sampleRate, pcm }` は受け取った時系列を維持し、`encodeWav(pcm, { sampleRate, channels: 1, bitsPerSample: 16 })` で変換する。ラベルには話者と共通時刻での区間を入れる。[頭脳の適合判定](../../../../../apps/soul/agent/src/mind/brains.mjs)・[Codex アダプター](../../../../../apps/soul/agent/src/mind/codex-session.mjs)・[既存 WAV エンコーダー](../../../../../apps/soul/agent/src/voice/wav-encode.mjs)
- 配信・Discord の音声を送る毎回、場と取得スナップショットがまだ有効かを判定する同期の `isAudioInputCurrent` を指定する。`turn/start` の直前に `true` が返った場合に音声を残す。`false`、同期例外、その他の戻り値では音声とラベルを外し、テキスト・画像で続ける。WAV への変換が失敗した場合は、Wave 2 が送信前に音声なしで続けて理由を記録する。
- アダプターは設定と実効モデルを確認し、App Server の `thread/start` 応答で `thread.ephemeral === true` を確認できたスレッドで音声を許可する。実効状態を現在のスレッドごとに判定し、確認後に一時 WAV を作る。Wave 2 は音声を有効にする場の会話セッションで `ephemeral: true` を要求する。
- `audioClips` が空でないとき、`onTurnStarted` と成功結果の `audioInput` に `{ status, clipCount }` が付く。`sent` は App Server が音声付きターンを受理した意味で、`clipCount` は受理された本数。音声を外した場合は `unsupported-model`、`persistent-thread`、`thread-persistence-unknown`、`preparation-failed`、`invalidated` のいずれかと `clipCount: 0`。秒数と人数は送ったスナップショットから数える。`ask` が成功し、結果が `sent` で、同じ場のスナップショットが有効な場合に境界を進める。準備失敗・無効化・ターン失敗時は境界を進めない。アダプターは `turn/start` 後に再推論しない。

## 隔離した入力確認

アダプターに実効一時スレッドのチェックを追加した後で、製品が解決する未改変の Codex App Server 0.177.3 と `gpt-6.3-astra` の `low` を使用した。専用作業フォルダ、専用 Codex ホーム、合成音声と生成 PNG を使った。

| 入力 | 確認したこと |
| --- | --- |
| WAV 1 本、180 秒 | 冒頭の「雪だるま」「青い風船」と末尾の「左の方」を再現。初出力 5,821 ms。 |
| ラベル付き WAV 2 本、4.109 秒と 4.574 秒、PNG 1 枚 | 逆順に渡した 2 本の台詞が話者カエデ、話者ツバキのラベルに対応し、画像にだけある `COPPER-472` も応答に現れた。初出力 4,496 ms。 |

各 `ask` の後に一時メディア 0 件。`dispose` 後の作業フォルダと隔離認証ホームの削除を確認した。この180秒は入力可否の試験で、保持時間の既定値と運用は設定側が扱う。ローカル証跡は `tmp/chappy-audio-latency-1212/wave-1b-adapter-smoke.{mjs,ps1,log}`。

## App Server のローカルスレッド

実効一時スレッドのチェックを追加する前に、同じ合成 WAV で永続と一時スレッドを比較した。**永続スレッドでは、一時 WAV の削除後も rollout JSONL に音声が残った。** `data:audio/wav;base64` をメモリ内で復号した 146,414 バイトが入力 WAV と完全一致した。通常の `dispose` 後は rollout と検査した音声マーカーが消えた。SQLite/WAL で見つかった関連情報は一時パスやラベル、応答などのメタデータだった。一時スレッドでは `ask` と `dispose` の後に、走査した各 75 ファイルに rollout・音声マーカーが検出されなかった。隔離ホームは双方とも削除済み。ローカル証跡は `wave-1b-audio-persistence.{mjs,log}` と `wave-1b-ephemeral-audio-persistence.log`。

一時スレッドでは音声付きの第1ターンに続き、同じスレッドの第2ターンで以前の英数字と音声由来の語を再現した。手動 `compact()` が成功し、人格指示の差し戻しと第3ターンでの再現も確認した。`ask` 完了後に専用 App Server を強制終了すると会話キーが無効になった。停止前後に rollout・音声マーカー・WAV は検出されず、親の `dispose` で作業フォルダが消えた。Node 本体を推論途中に強制終了する試験は未実施で、生成後に `finally` が走らない場合は一時 WAV が残りうる。既存の起動時掃除は台帳上の永続 rollout を対象とする。ローカル証跡は `wave-1b-ephemeral-context.log`。

従来の永続スレッドは、旧 SDK の再開で暗黙の履歴とキャッシュを維持するために選ばれた。現アダプターは接続内のスレッドを再利用し、接続が失われると新規スレッドになる。次の発話でモデルや会話指示を切り替える際にはセッションを置換し、新しい会話キーに直近の転写を再注入する。すでに開いた永続セッションで音声を有効にする場合は、次回の発話で一時スレッドを新設し、直近の転写を再注入する。無効化時にすでに聞いた内容もモデルの会話から外すには、音声の新規送信を止めた上でスレッドを置換する。[永続スレッドを採用した経緯](../../../soul/brain-swap.md)・[セッションの更新](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs#L508)・[会話キーの再注入](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs#L132)

正常終了の記憶書き出しは、Cockpit の転写と資料を独立した書き出し役に渡す。会話の rollout からの読み出しを使わないため、会話スレッドを一時扱いにすること自体は正常終了の記憶保存の機構を変えない。実配信・実 VC・通常の記憶を使った動作確認は未実施。[書き出し役の構成](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs#L750)・[閉場時の引き渡し](../../../../../apps/soul/agent/src/cockpit/venue/role-hooks.mjs#L130)
