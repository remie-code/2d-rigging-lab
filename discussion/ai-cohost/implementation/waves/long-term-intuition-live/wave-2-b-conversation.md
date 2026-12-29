# Wave 2 B　確定した会話の観測

[共通仕様](wave-1-c.md) ｜ [実装](../../../../../apps/soul/agent/src/mind/long-term-conversation.mjs) ｜ [試験](../../../../../apps/soul/agent/src/mind/long-term-conversation.test.mjs)

## A・C への受け渡し

`observeLongTermConversation({ buffer, venue, roleId, generation, onUtterance })` は解除関数を返す。C が場の[転写の正本](../../../../../apps/soul/agent/src/ears/transcript-buffer.mjs)ごとに一度だけ購読する。場は `stream` または `discord`、ロールは現在の ID、世代は非負の安全な整数。購読時の値を固定する。正本・場・ロールの交代や VC 離脱、移動、設定 OFF で解除し、再開は新しい世代で行う。

通知先は `onUtterance({ venue, roleId, generation, seq, appendedAtMs, speaker, text, speakerId? })`。追記時の壁時計と正本の連番を保持する。購読前の行は再生しない。ゲーム・出来事・空転写・咳などで連番に欠けがあっても詰めない。通知はマイクロタスクで開始し、同時刻や別の購読者からの入れ子の追記も連番順。先行する照合の完了を待たない。解除は冪等で、未通知分も取り消す。開始済みの照合結果は A・C が完了時と配送前に世代などを再確認する。

- 配信者・VC 参加者の `you` と受理済みの `viewer` は引用もそのまま残す。Discord の `you` に ID があるときだけ、購読中に限り `speaker-1` 等の番号で区別する。表示名、元の参加者 ID、録音区間は渡さない。
- `soul` の ID が別ロールなら除外。本人の発話は正本に確定した範囲から遮断・強制停止・再生中断の末尾注記を除く。NG 検査の固定行は捨て、既存の応答解析で依頼と沈黙の記号を落とす。未発声の続きを推定しない。
- 通知先の同期例外や Promise の拒否は正本や他の購読者に返さない。観測側は出力を記録しない。照合側で故障を診断する際も、本文、話者名・ID、未加工の例外を転記しない。

## 再現

リポジトリ直下で Node.js v24.19.0 を使用。合成入力を実際の正本に積み、観測の6件を含む71件が合格した。

```powershell
node --test apps/soul/agent/src/mind/long-term-conversation.test.mjs apps/soul/agent/src/ears/transcript-buffer.test.mjs apps/soul/agent/src/mind/barge-in.test.mjs apps/soul/agent/src/mind/incremental-sentence-tag-buffer.test.mjs apps/soul/agent/src/mind/recall-tag.test.mjs
```

新規2モジュールの `node --check` も合格。参考に `tsc --noEmit --allowJs --target esnext --module nodenext --strictNullChecks --skipLibCheck` で観測モジュールを指定したところ、当該ファイルの指摘はなく、依存先の `fire-latency.mjs` や `fire-orchestrator.mjs` 等に型エラーがあり全体は未合格。

場への実接続、ON/OFF の切替制御、照合・配送とその診断は未接続。通常応答の実測や実ユーザーの記録による検証もこの試験には含まない。
