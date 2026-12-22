# 視覚の直感と黙る選択　Wave 1 の基盤

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [合意](../../../cognition/visual-intuition-live.md) ／ [独立レビュー](../../reviews/visual-intuition-live/wave-1-review.md)

**独立レビュー2巡、差し戻し1回で合格。** 初回に補助面の不可視文字を挟んだ合図、未完の合図が続いた場合、句点だけが残った場合の誤発話を発見し、修正した。レビュー側では最終版で591件、録画3本、追加の132通りの分割を確認した。実装担当の試験とは重複がある。

## 録画で確かめたこと

Gnome A は `apps/soul/agent/src/visual-intuition/` に検出・経験の集約・慣れと試験、`scripts/verify-visual-intuition.mjs` に録画の比較を実装した。製品は実験モジュールを参照しない。計9,000枚を白黒画像から処理し、全83件の候補・開始・確定・代表・上位5件・照合元・分類・倍率・残すかどうかが[録画実験](../../../experiments/visual-habituation.md)と一致した。件数は思考のきっかけの候補を表す。実際に話す頻度は未確認。

| 録画各5分 | 確定 | 慣れの適用後に残った件数 |
|---|---:|---:|
| アークナイツ | 25 | 15 |
| エルデンリング | 44 | 30 |
| エンドフィールド | 14 | 10 |

`createVisualIntuition({threshold: 16, similarityThreshold: 0.38, coefficient: 0.7, onLookup})` の3数値は既定値。1 tick は100 ms。起点 s から [s, s+20) を固定でまとめ、[s−10, s+20) の30枚で照合する。s+20に確定し、見送りも計上する。欠落や準備中の値があれば照合・登録を省き等倍で評価する。

過去の経験ごとに、確定時刻から60分までは重み1、その後90分まで直線的に0にする。最も近く境界を満たした過去の分類について、生存する過去の重みの和を係数の指数とした。90分で照合・回数から外し、同じ分類の最古の有効な経験を先頭とする。見送った経験を介した連鎖でも失効済みの回数を引き継がない。`onLookup` で照合時間、`stats()` で履歴件数と特徴量の容量を測れる。

## 指定窓の観測と次の Wave への受け渡し

Gnome C が `native/wgc/`、`src/cockpit/venue/window-capture.mjs`、`src/eyes/` の WGC・撮影セッション・観測と試験を担当。WGC で同一フレームから JPEG と320×180の8ビット白黒画像を得る。通常撮影・OCRと同時なら通常側の撮影に合わせ、観測だけなら次の描画を待たない。既に実行中の1回分の待ち時間は実機で測る。

1. `createVisualObservation({captureImpl: windowCapture.captureForObservation, onTick, onReset, onError})` を用意し、`setSource(venueKey, title)` と `stop()` で期間を区切る。指定窓のみに限定する。
2. `onTick({tick, gray, images, isCurrent})` 内で `observe(tick, gray)` を呼ぶ。欠落は null または時刻の飛び。200 ms 以上遅れた画像は採らない。同じ tick に確定と開始が重なれば `images.confirm(confirmed.startTick, confirmed.retained)` を先に、`images.begin(started.startTick)` を次に呼ぶ。
3. `images.peek()` は有効な保留があれば時系列の frames と再検査用の isCurrent を返す。判定中と保留中は各3枚まで、起点・途中・最新を保持する。1枚あたりBase64で2,097,152文字、起点90秒・最新10秒を上限とした。消費時に `images.clearPending()` し、送信直前にも取得済みの `isCurrent()` で世代と寿命を検査する。
4. `onReset({keepExperience})` では未送信画像と保留を取り消す。最小化やリサイズで撮影権限が失効したら true で `resetShortTerm()` を呼ぶ。再開後にプロセスID・ウィンドウハンドル・プロセス開始時刻が同じなら、休止期間を含めて tick と慣れを引き継ぐ。別の窓と判明すれば最初の画像を渡す前に false で `reset()` して tick を0へ戻す。場の終了・指定先変更も全消去する。単なるタイマー遅延では期限内かつ同じ世代の画像は残す。

## 黙って見守る選択

Gnome B が `skills/silence.md`、`src/mind/` の固定指示・文の分割・応答処理・両セッション・中断識別、`src/voice/speech-streamer.mjs`、Cockpit の会話指示・手動応答・ログ・通知と関連試験を担当した。Decision の選択肢は維持し、通常の会話でも本人に届いた後に黙れる。話すときに毎回付ける記号はない。

- `fire()` で単独の `<silent>` は `{fired: false, reason: "intentional-silence", fireId, ...}`。既読・使用量を記録し、空応答の警告、TTS、発話モーション、会話行を作らず、二人の沈黙を途切れさせない。
- 分割・余白・ゼロ幅文字・全角・大小文字を考慮する。教示は単独の返答に限定する。本文や頼みごとと混在したら目印だけを取り除き、通常の文は全文の完了を待たず先に読み始める。
- 空、途切れた記号、重複などは `empty-reply`、SDK が明示した中断は `turn-interrupted`、失敗は `error` と区別する。
- Codex は画像を渡して黙った後に同じスレッドへ新たな発言だけを渡すこと、Claude 系はセッションの継続を模擬接続で確認した。実際の本人があとから同じ場面を思い出せるかは未確認。

## 再現と未確認事項

`apps/soul/agent` から Node.js v24.19.0 で実行。WGC はビルド成功。A は16件と録画3本、C は視覚系103件、B は修正後に会話・音声・設定の1,258件が成功した。末尾の3ファイル20件はハードリンク制限のため別途許可を得て初回に成功し、文字処理の修正後は再実行していない。

```powershell
.\native\wgc\build.cmd
node --test "src/visual-intuition/*.test.mjs"
node scripts/verify-visual-intuition.mjs
node --test "src/eyes/*.test.mjs"
$files = Get-ChildItem -Path src/mind/*.test.mjs,src/voice/*.test.mjs,src/voice/engines/*.test.mjs -Exclude codex-short-term-memory.test.mjs,speech-sentence-motion.test.mjs,speech-sentence-playback.test.mjs | ForEach-Object FullName
node --test @files src/cockpit/view-logic/control.test.mjs src/cockpit/view-logic/ghost.test.mjs src/cockpit/view-logic/conversation-instruction.test.mjs src/cockpit/cockpit-ui-settings.test.mjs src/cockpit/settings-details.test.mjs src/cockpit/view-logic/glance-timeline.test.mjs scripts/cockpit.test.mjs scripts/cockpit-discord-c.test.mjs scripts/cockpit-discord-f.test.mjs
node --test src/mind/codex-short-term-memory.test.mjs src/mind/speech-sentence-motion.test.mjs src/mind/speech-sentence-playback.test.mjs
```

独立レビューでは窓の一時失効から復帰させ、30秒・75分・90分後の実効回数が2・1.5・1、別窓なら通番0・実効回数1、全条件で古い画像が失効することを確認した。Wave 2 で直感の単独思考・通常会話との合流・発話中の保留と自発OFF時の発声抑止を接続する。配信・Discordでの場の操作、実窓での撮影頻度・画素・負荷・3時間の計測、本人の評価は後続の確認事項。
