# Wave 4 B　検索の依頼から結果を含む推論まで

[6 Wave の計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [受け渡し](wave-1-c.md) ｜ [無言検索](wave-2-b.md) ｜ [診断の形式](wave-2-c.md) ｜ [一節の発生](wave-3-a.md)

## 依頼ごとの記録

[検索の文脈](../../../../../apps/soul/agent/src/mind/recall-context.mjs)は、同じ Fire の依頼にも1件ずつプロセス内連番の `requestId` を割り当てる。起点の `fireId`、場、接続世代を記録し、一節を受け取った回は `occurrenceId` も添える。通常の検索には一節も自動照合の有効設定も必要ない。

| 段階 | 記録する時点 |
| --- | --- |
| `requested`、`queued`、`dropped` | 依頼の生成、1件の待ち、上限を超えた依頼の見送り |
| `started`、`found`、`not-found`、`failed` | [検索係](../../../../../apps/soul/agent/src/mind/recall-desk.mjs)の着手と検索結果。本人が忙しい間も判定・配送を待たずに結果を記録 |
| `avoided`、`deferred` | 話題を避ける判定や自発発話禁止などで前置きを予約。予約失敗、受領前の失効、会話配送の終了は `discarded` |
| `received` | 結果を含む入力を渡した Fire が `received(fireId)` を呼ぶ。以後その Fire の番号を使用。受付番号だけが付いて未受領なら、有効な結果を前置きへ回す |
| `speech` | 受領した推論の完了時に発声・無言・発話禁止・割込・空応答・失敗を区別。受領後の割込でも再配送しない |

新しい記録は[診断の許可項目](../../../../../apps/soul/agent/src/long-term-intuition/diagnostics.mjs)だけを使う。依頼文、要約、例外の本文、ロール名、写真を渡さない。従来の操縦席の `recall-step` とは別に発行する。

独立レビュー後、送信から受理までの間に場が替わる場合を追加した。`dispatched()` の後に失効すると、発話権をただちに失い、受領と破棄のどちらを記録するかだけを保留する。受理された場合は `received()` で履歴を一度だけ残す。拒否された場合は `rejected()` で失効分を破棄する。有効なまま拒否された入力は再試行できる。

## 権限と閉場

- 発話禁止は依頼元から引き継ぎ、途中で失った自発発話の許可も戻さない。観測の合間に OFF から ON に戻った場合の検出は、場の接続側が `scope.canSpeak()` に反映する。自発不可なら結果専用の発火を行わず、同じ依頼の写真と一緒に前置きを予約する。前置きの消費先や通常会話の発話条件は Fire 側が扱う。
- 場・ロール・世代・記憶の失効を受付、待機からの着手、置き場の準備後のセッション作成、検索完了、判定後、配送で確認する。失効後に古い結果を次の場に渡さない。`dispose()` は待機中の仕事と配送を破棄する。
- [元の場の終了手順](../local-task-sessions/basis.md)と[最後の書き手への受け渡し](../reflection-photo-diary/wave-4-b.md)を維持する。正規閉場の `stopAccepting()` で会話への配送を止め、受付時のロールと置き場で準備済みの仕事は待機分も完了させる。元の場の書き手には写真の制御行を除いた全文を渡す。

## 再現と範囲

リポジトリ直下、PowerShell、Node.js v24.19.0 で64件合格。失敗・取消・スキップなし。本体2本と[文脈の新規試験](../../../../../apps/soul/agent/src/mind/recall-context.test.mjs)は次の型検査に合格した。[検索係の試験](../../../../../apps/soul/agent/src/mind/recall-desk.test.mjs)も含めると、既存の `Map.get` の戻り値について TS2532 が26件残る。TypeScript の Compiler API で HEAD とファイル・コード・該当行を照合し、新規の指摘は0件。

```powershell
Set-Location apps/soul/agent
node --test src/mind/recall-context.test.mjs src/mind/recall-desk.test.mjs src/mind/recall-photos.test.mjs src/mind/recall.test.mjs src/long-term-intuition/diagnostics.test.mjs
node ../../../node_modules/typescript/bin/tsc --noEmit --allowJs --target esnext --module nodenext --strictNullChecks --skipLibCheck src/mind/recall-desk.mjs src/mind/recall-context.mjs src/mind/recall-context.test.mjs
```

検索・判定・発火は代役を使った。正規閉場は実際の `runRecall` と代役のセッションで確認した。推論入力への実際の添付、単独直観との競合、場の接続と設定切替は別の統合試験が対象。この試験では実配信や実モデルの性能を評価していない。
