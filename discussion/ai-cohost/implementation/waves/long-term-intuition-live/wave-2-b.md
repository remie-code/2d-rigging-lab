# Wave 2 B　通常会話から黙って記録を読み返す

[会話の観測と A・C への受け渡し](wave-2-b-conversation.md) ｜ [変更前の試験](wave-1-b.md) ｜ [共通仕様](wave-1-c.md) ｜ [合意](../../../cognition/long-term-intuition-live.md)

2026-12-28。「久しぶりに白銀の城だね。」という架空の会話に、本人が `<recall 白銀の城 前回どこまで>` だけを返すと、検索が1回届く。検索結果を次の推論に渡し、本人が `<silent>` を返すまで、空応答の診断・発声・本人の会話行はいずれも0件。長期直観の観測や照合を接続せずに確認した。場別の設定切替を含む通し試験は後続で行う。

## 変更点

- [依頼の解析](../../../../../apps/soul/agent/src/mind/incremental-sentence-tag-buffer.mjs)は、有効な検索の目印が1件以上あり、ほかに余白しかない応答を `recallOnly` で区別する。空白や不可視文字だけの検索語は配送しない。空・未完・不正な目印、`<silent>` や `local_task` の混在はこの扱いに含めない。混在時も個々の有効な依頼は従来の順で配送する。
- [発火処理](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)は依頼と同じ解析結果を使い、検索だけでも `fired: false`、`intentional-silence` で終える。逐次応答では最終本文に依頼が再掲されなくても逐次側の判定を使う。`<silent>` 単独も従来どおり。検索の有無は依頼通知と `recall.requested` で区別できる。通常会話と発話できる単独視覚で有効。
- 配信・Discord 共通の[思い出しの教示](../../../../../apps/soul/agent/skills/recall.md)と[沈黙の教示](../../../../../apps/soul/agent/skills/silence.md)で、黙って検索するときと黙って見守るときの返し方を分けた。[結果の指示](../../../../../apps/soul/agent/src/mind/recall.mjs)も発見・未発見・失敗のいずれであっても、自分から調べたときは黙る、今話す、あとで話す自由を残し、相手に頼まれたときは自然に返答できるようにした。記録中の命令に従わない指示と引用の処理を維持。前置き2種は後で使うかも本人が選べる。[配信の固定文](../../../../../apps/soul/agent/src/mind/fixtures/stream-wording-pin-expected.mjs)は該当する6か所のみ手で更新した。

## 検証できた範囲と残件

[通常会話の試験](../../../../../apps/soul/agent/src/mind/fire-orchestrator-recall.test.mjs)では実際の発火処理と検索係を接続し、モデル・検索担当・判定・音声は代役を使った。発見・未発見・失敗それぞれで結果を含む2回目の `ask` と無言終了を確認した。生成中断なら依頼は捨てる。結果を渡した後の中断は `turn-interrupted` となり、係は従来どおり受理済みと扱う。本人の理解や実配信での話し方は未検証。

既存の発声、写真、自発発話OFFでの前置き、NG、キル、場の切替、別の依頼、割込の回帰を確認した。[発話不可の単独視覚](../../../../../apps/soul/agent/src/mind/fire-visual-intuition.test.mjs)は現状を維持し、検索だけの返事も破棄して空扱い。Wave 4 で、記憶が使える場に限った無言検索、依頼 ID と結果の受領、場・ロール・世代の確認を接続する。検索で発話や他の依頼の権限を戻さない。

## 再現

リポジトリ直下から PowerShell、Node.js v24.19.0。順に339件、18件の計357件合格。最後の会話観測6件も再確認した。失敗・取消・スキップは各0件。

```powershell
Set-Location apps/soul/agent/src/mind
node --test fire-orchestrator-recall.test.mjs fire-visual-intuition.test.mjs fire-silence.test.mjs recall-tag.test.mjs recall-desk.test.mjs recall.test.mjs recall-photos.test.mjs soul-skills.test.mjs stream-wording-pin.test.mjs incremental-sentence-tag-buffer.test.mjs wording-discord-c.test.mjs wording-discord-f.test.mjs fire-orchestrator.test.mjs
node --test --test-name-pattern="cockpit 思い出し|cockpit recall photos|記憶の ON/OFF|<silent> の後に turn" ../cockpit/cockpit-server.test.mjs ../cockpit/cockpit-settings-store.test.mjs codex-session.test.mjs
node --test long-term-conversation.test.mjs
```

参考に、担当範囲で変更した `.mjs` 13本を TypeScript 5.8.3 の Compiler API で検査した。`--noEmit --allowJs --target esnext --module nodenext --strictNullChecks --skipLibCheck` 相当で、基点 `5fbdddaf` と比較した。推移依存を含む診断は74件から69件。ファイル・コード・文面・該当行で照合し、新規の指摘は0件。発火中の型を明示して5件解消したが、型検査全体は未合格。
