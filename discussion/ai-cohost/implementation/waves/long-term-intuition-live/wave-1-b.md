# Wave 1 B　無言検索の変更前の挙動

[6 Wave 計画](../../orchestration/long-term-intuition-live-wave-plan.md) ／ [合意と現状](../../../cognition/long-term-intuition-live.md) ／ [通常の依頼と結果の試験](../../../../../apps/soul/agent/src/mind/fire-orchestrator-recall.test.mjs) ／ [単独視覚の試験](../../../../../apps/soul/agent/src/mind/fire-visual-intuition.test.mjs)

2026-12-28。通常の会話と発話可能な単独の視覚直観では、検索依頼だけでも担当に届く。ただし空応答の警告が出る。検索結果を受け取って無言で終えることもできるが、現行の教示は検索の前後に話すよう促している。

## 追加した6件

本番の発火処理・依頼の抽出・転写バッファを通し、通常の一括応答ではさらに思い出しの係まで接続した。入力は架空の会話と画像、検索結果は架空の一節。会話モデル、検索担当、判定、音声出力は代役を使った。実ユーザーの記録や実サービスは使っていない。

| 条件 | 観測した結果 |
|---|---|
| 通常の会話で「久しぶりに白銀の城だね。」に `<recall 白銀の城 前回どこまで>` だけを返す | `fired: false`、`empty-reply`、診断 `fireEmptyReply`。検索は1回。2回目の `ask` に依頼と「北の橋まで進んだ。」、記録内の命令に従わない指示、短く自然に話す指示が入る。`<silent>` で終えると `intentional-silence`。空警告は初回だけで、どちらにも発声・本人の会話行はない。 |
| 同じ結果を渡した2回目の `ask` が中断 | `turn-interrupted`。通常の沈黙とは区別できる。係の通知は両方とも `started → found`。再配送のための前置きはない。 |
| 逐次応答で依頼の締めを受信し、生成完了前に中断 | `turn-interrupted`。配送も空警告もない。次の正常な依頼だけが `idle` で1回届き、空警告が出る。 |
| 発話可能な単独視覚で依頼だけ | 発話と沈黙を選べる教示。依頼は1回届き、`empty-reply` と空警告が出る。 |
| 発話不可の単独視覚で依頼だけ | 教示は `<silent>` のみを要求。依頼は届かず、`empty-reply` と空警告が出る。 |
| 発話不可の単独視覚で本文なし、検索と `local_task` を併記 | 両方とも届かず `empty-reply`。本文を含む場合は既存試験で `intuition-muted`。いずれも発声・本人の会話行はない。 |

結果を載せたかは `ask` の引数で確認した。[係](../../../../../apps/soul/agent/src/mind/recall-desk.mjs) は `fireId` が数値なら受理済みと扱う。`found` だけでは、入力への添付、推論の完了、本人が黙る選択をしたかは判別できない。実モデルが内容を理解したかは未検証。

## 既存試験と後続の差分

- **教示と結果**　`soul-skills` と `stream-wording-pin` は、先に一言話してから依頼する教示と配信の文面を固定している。`recall` と `recall-desk` では、未発見・失敗時にも結果を伝えるよう促し、自発発話OFFでは判定・発火をせず次の会話に前置きする。Wave 2 では長期直観OFFでも本人発の検索の前後で黙れるようにし、頼まれたときの自然な返答も維持する。教示、結果の誘導文、正常な検索だけを空警告とする期待値が変更対象。
- **権限**　`recall-tag`、`fire-silence`、発火・Cockpit の既存試験で、空や未完の目印、通常時の両担当への配送、NG、キル、場の切替、写真、担当不在を確認した。発話禁止中に有効な記憶検索を通す際も、発声や他の依頼を許可しない。Wave 4 の単独推論や合流、停止・割込の確認では、依頼の破棄、結果の添付、無言終了を別々に観測する。
- **記憶OFF**　[設定](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs) の旧 `memoryEnabled` は無視され、[Cockpit](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs) の旧 `POST /api/memory` は404。現行の `canRequestRecall(buffer)` は場が開いていて転写が同一かを確認する。発火処理では両担当への配送に共通で使う。記憶OFFの動作は今回未検証。後続では[共通仕様](wave-1-c.md)に沿って、当該ロールで記憶を利用できない間は検索と結果の持ち込みを止めることを確認する。自発発話OFFや担当不在の試験はそれぞれ別の条件。

## 再現

リポジトリ直下から PowerShell、Node.js v24.19.0。1行目の移動後、順に157件、18件、合計175件合格。失敗・取消・スキップ各0件。本番コードの変更なし。

```powershell
Set-Location apps/soul/agent/src/mind
node --test fire-orchestrator-recall.test.mjs fire-visual-intuition.test.mjs fire-silence.test.mjs recall-tag.test.mjs recall-desk.test.mjs recall.test.mjs recall-photos.test.mjs soul-skills.test.mjs stream-wording-pin.test.mjs
node --test --test-name-pattern="cockpit 思い出し|cockpit recall photos|記憶の ON/OFF|<silent> の後に turn" ../cockpit/cockpit-server.test.mjs ../cockpit/cockpit-settings-store.test.mjs codex-session.test.mjs
```
