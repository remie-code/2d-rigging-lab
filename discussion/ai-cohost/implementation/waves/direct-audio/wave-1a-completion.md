# Wave 1A 音声の取得と保持の完了記録

[計画](../../orchestration/direct-audio-wave-plan.md) · [合意](../../../architecture/direct-audio.md) · [独立レビュー](../../reviews/direct-audio/wave-1a-review.md)

独立レビューは第3ループで合格。配信では文字起こし用の判定に入る前の PCM を無音も含めて保持する。Discord では話者別に受信 PCM を保持し、受信しなかった部分に無音を足さない。直接入力用の履歴はメモリ内にあり、既定で無効、上限は180秒。受音と履歴はモデルに依存しない。

## Wave 2 からの利用

- `createEarPipeline()` と `createDiscordExperience()` の戻り値に `.directAudio` がある。`configure({ enabled, maxDurationMs })` で制御する。`maxDurationMs` はミリ秒で、省略すると直近の上限を使う。Discord の設定値は体験に保持され、接続した VC ごとに履歴を取り直す。場を切り替える際は Wave 2 から旧口を無効化する。
- 発話推論を始める時点で `snapshot()` を呼ぶ。無効時や Discord の VC 外では `null`、有効でも音がなければ `segments: []` を返す。`startMs` は前回確定した採取境界で、`endMs` は今回の採取時刻と採用区間末尾の最大値。`availableFromMs` は保持窓の下限で、録音された区間は `segments` を使う。`retentionLimited` は未確定の時間範囲が上限を超えたか、上限で PCM が欠けたことを示す。
- 各区間は開始順で `{ speakerId, speakerName, startMs, endMs, sampleRate, pcm }` を持つ。PCM はモノラルの符号付き16ビットリトルエンディアン。`pcm` を読むたび独立の Buffer を得る。配信は `speakerId` が `null`。Discord の `speakerName` は解決前は `null` で、解決後に採取したスナップショットから反映する。無受音の時間を含む時計と実 PCM の長さは別で、実 PCM の秒数は `pcm.length / (2 * sampleRate)` で求める。
- 場や VC が有効かを統合側で確かめ、送信直前に採取した口の `isCurrent(snapshot)` を照会する。音声を実際に渡した推論が成功したときに同じ口の `acknowledge(snapshot)` を呼ぶ。失敗・中止・音声なしの継続では確定を進めない。採取後の新着は次回に残る。区間の時刻が `snapshot.startMs` より前でも、到着順で次回分に入った PCM をその時刻で切り直さない。
- 無効化、耳の廃棄、Discord の終了・退出・移動で旧世代が失効する。取得済みの PCM は呼び出し側のコピーなので、旧世代で開始した準備・送信は Wave 2 側でも中止する。

## 検証

- 第1ループで Discord 受信時刻の隙間と同時着信の境界、保持窓拡張時の下限の巻き戻りを検出して修正した。第2ループで取得開始前と推定される PCM と、VC 移動後の所属未確認の着信が新しい直接履歴に入りうることを検出して修正した。現在 VC の所属を確認できた話者の PCM を直接履歴に取り込み、所属未確認の話者も既存の文字起こし経路は利用できる。
- 第3ループで実装担当と独立レビュー担当が耳・Discord の試験を各309件実行し、全件通過した。担当範囲の `git diff --check` も通過した。実マイク、実 VC、本人の設定、モデルへの送信は未使用。区間時刻はローカルの単調時計と PCM 長からの推定で、FFmpeg・Discord の実際の録音時刻は測定していない。

```powershell
node --test apps/soul/agent/src/ears/**/*.test.mjs apps/soul/agent/src/ears/*.test.mjs apps/soul/agent/src/discord/*.test.mjs
```

変更ファイルは[共通履歴](../../../../../apps/soul/agent/src/ears/direct-audio-history.mjs)と[その試験](../../../../../apps/soul/agent/src/ears/direct-audio-history.test.mjs)、[配信の耳](../../../../../apps/soul/agent/src/ears/ear-pipeline.mjs)と[その試験](../../../../../apps/soul/agent/src/ears/ear-pipeline.test.mjs)、[Discord 受音](../../../../../apps/soul/agent/src/discord/discord-experience.mjs)と[その試験](../../../../../apps/soul/agent/src/discord/discord-experience-discord-i.test.mjs)の6件。
