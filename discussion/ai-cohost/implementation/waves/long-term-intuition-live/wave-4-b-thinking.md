# Wave 4 B　長期的直観の保留と受領

[共通仕様](wave-1-c.md) ｜ [発生制御](wave-3-a.md) ｜ [実装](../../../../../apps/soul/agent/src/mind/long-term-thinking.mjs) ｜ [試験](../../../../../apps/soul/agent/src/mind/long-term-thinking.test.mjs)

## 一節を渡すまで

場・ロール・接続世代につき一つの `createLongTermThinking` が、照合側の発生を `offer` で受ける。照合側は正本の順に処理し、発言の連番に1を足して発生 ID とする。前回以下の ID は再送として見送り、受領後も再投入しない。発生ごとに保留し、先着順に一節ずつ扱う。期限は起点の発言の `observedAtMs` から30秒で、照合や準備の完了時刻では延長しない。期限切れは次の発言がなくてもタイマーで回収する。

1. 通常応答の処理中は保留する。空きができると `wake()` が先頭の版を非同期で確認する。確認途中に来た通常応答はそのまま進む。確認後にまだ忙しければ次の空きで再確認する。
2. 確認が済んでから次の `setImmediate` までに通常応答か視覚の発火があれば、同期の `merge(options)` で一節を渡す。合流先の既存の発話条件を維持する。合流先がなく、発話中・判定中でもなければ `cause.type = "long-term-intuition"` と `intuitionOnly = true` で単独の推論を開始する。単独開始後に届いた視覚は視覚側に残り、次の空きで処理する。
3. 版の確認には照合側が発行したオブジェクトをそのまま使う。非同期の `isCurrent(occurrence)` に加え、合流・単独開始時と送信前に `isActive(occurrence)` で発行元が今も有効と認めるか確認する。場、ロール、設定の変更や索引の更新で古い発生を無効にできる。送信直前にファイルを再読する処理は入れていない。
4. `options.longTerm` は本人向けの日付・出典・一節と、内部の発生 ID、送信と受領を管理する関数を持つ。送信直前の `isCurrent()` が真なら一節を載せる。受理通知を待つ経路では `dispatched()` で破棄タイマーを止める。受理までに期限を越えたり場が失効したりしても、受理された事実は `received(fireId)` で一度だけ記録し、失効した権限を戻さない。拒否された場合は `rejected()` で元の期限と版を再確認し、有効な場合だけ再送できる。
5. 終了時に場の `finally` から `settled(result)` を呼ぶ。受理されなかった場合は理由付きで破棄。受領後の沈黙、発話、中断、失敗等は発声の結果として記録し、再配送しない。診断は[共通形式](../../../../../apps/soul/agent/src/long-term-intuition/diagnostics.mjs)で本文・ロール・経験 ID・未加工の例外を除外する。

単独推論では発話権を失っても黙って考えられる。発話開始前の人の発言、発話設定の OFF、通常応答の待機で単独発話を抑止し、再 ON しても同じ発生の権限は戻さない。発声開始後の割り込みは再生側が扱う。`defer` は呼びかけ・発話の区切り・手動を一つまで預かり、手動を優先する。自動応答は発話不可で無効、手動は再開時に場を再確認する。場を閉じれば両方無効になる。

同じ会話で長期 OFF・閾値変更・記憶不可になった場合、`close(reason, canResumeDeferred)` により保留中の通常応答を単独推論の終了後に再開する。停止時と再開時の両方で `canResumeDeferred(manual)` を確認する。再入室、ロール交代、キルは再開不可。自動応答は自発発話の許可が一度も切れていないことも確認する。

## 再現

リポジトリ直下、Node.js v24.19.0。レビュー1回目の修正後、制御21件と診断・入力・会話観測・発火時の記憶受領を合わせて53件、別に場の手動再開5件が合格。新規2ファイルの `node --check` も合格した。

```powershell
node --test apps/soul/agent/src/mind/long-term-thinking.test.mjs apps/soul/agent/src/long-term-intuition/diagnostics.test.mjs apps/soul/agent/src/long-term-intuition/fixtures.test.mjs apps/soul/agent/src/mind/long-term-conversation.test.mjs apps/soul/agent/src/mind/fire-memory-input.test.mjs
node --test --test-name-pattern="単独推論中に受け付けた手動応答" apps/soul/agent/src/cockpit/long-term-venue.test.mjs
```

合成入力を使用した。同時・後着の競合には実際の [createVisualThinking](../../../../../apps/soul/agent/src/cockpit/visual-thinking.mjs) を使った。発言から29,990 ms で送信し15 ms 後に受理した場合、未受理のまま拒否された場合、再試行する場合を分けて確認した。実機の索引更新検知、実配信の遅延測定はこの件数に含めない。
