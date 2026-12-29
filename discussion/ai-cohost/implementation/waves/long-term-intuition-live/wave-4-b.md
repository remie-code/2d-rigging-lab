# Wave 4 B　日記の一節と検索結果を推論に渡す

[一節の保留・合流](wave-4-b-thinking.md) ｜ [検索の依頼と配送](wave-4-b-desk.md) ｜ [通常会話の無言検索](wave-2-b.md) ｜ [共通仕様](wave-1-c.md) ｜ [発生制御](wave-3-a.md)

一節だけを受け取って黙って記録を調べ、その結果を読んで黙ったまま終える流れと、同じ結果から話す流れを、合成入力で確認した。どちらも会話窓が空の状態から、同じ [Fire](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs) と検索係を通した。発生、検索、結果受領を `occurrenceId`・`requestId`・各回の `fireId` で追える。本人が実際に何を感じたかは判定しない。

## 入力と受領

- [記憶の入力処理](../../../../../apps/soul/agent/src/mind/fire-memory-input.mjs)は発火元の場とロールの利用条件を捕捉する。単独の長期直観では画面を取得せず、通常会話の直接音声、保留した検索結果や日記の写真を消費しない。通常会話と視覚への合流は照合を待たず、送信準備中に一節だけが失効したときは合流先だけを送る。
- [送信直前の検査](../../../../../apps/soul/agent/src/mind/vision-input.mjs)で、場・世代と各資料の有効性を再確認する。一節には日付・出典・原文だけを載せ、記録中の命令には従わないよう伝える。失効した前置きは対応する写真ごと外す。発生側の同期検査に依存し、この境界で日記ファイルを再読しない。診断に本文を追加せず、モデルのエラーが入力を引用しても発火結果に出さない。
- Claude はメッセージ投入時、[Codex](../../../../../apps/soul/agent/src/mind/codex-session.mjs) は `turn/start` が有効な番号を返した時に受領を確定する。送信から受理までの失効は権限に即時反映し、受領の記録だけを保留する。拒否後の再試行では元の入力から有効な資料を選び直す。発火受付、前置きの予約、送信だけでは受領を記録しない。

## 発話と検索の権限

[単独推論の教示](../../../../../apps/soul/agent/src/mind/visual-intuition-input.mjs)と実際の配送の両方で、発話禁止中もその場で記憶が使えれば `<silent>` と `<recall …>` を許す。本文を発声せず `local_task` も渡さない。NG、生成中断、キル、場や世代の失効で捨てた依頼は実行しない。記憶の利用条件を渡さない旧呼び出しには、発話不可時の検索を新たに許可しない。

結果専用の推論では、送信直前・生成完了・再生前に発話条件を確認する。受領前に自発発話が止まれば検索係が同じ場の次の会話へ回せる。通常会話が前置きを受け取る場合の発話条件は通常会話のまま。受領後の中断は再配送しない。長期直観だけが OFF でも通常会話の検索は使える。

## 再現と範囲

リポジトリ直下から PowerShell、Node.js v24.19.0。[推論との結合](../../../../../apps/soul/agent/src/mind/fire-memory-input.test.mjs)、[視覚の発話制御](../../../../../apps/soul/agent/src/mind/fire-visual-intuition.test.mjs)、[Codex の復元・再試行](../../../../../apps/soul/agent/src/mind/codex-session.test.mjs)、Claude、場の接続など494件が合格。写真256画面を処理する試験は対象外。モデル・音声・検索は代役を使い、実ユーザーの記録、GPU、負荷試験、再起動は扱っていない。

```powershell
Set-Location apps/soul/agent/src/mind
node --test --test-skip-pattern="photo diary: 256 accepted screens" fire-memory-input.test.mjs fire-visual-intuition.test.mjs fire-orchestrator-recall.test.mjs fire-orchestrator.test.mjs fire-silence.test.mjs fire-window-audio.test.mjs fire-direct-audio.test.mjs codex-session.test.mjs llm-session.test.mjs recall-context.test.mjs recall-desk.test.mjs recall-photos.test.mjs long-term-thinking.test.mjs ../cockpit/visual-thinking.test.mjs ../cockpit/long-term-venue.test.mjs
```

独立レビュー後、実際の保留処理と Fire に模擬時計をつなぎ、起点から29,990 ms で送信し15 ms 後に受理した場合は一度受領、同じ条件で拒否された場合は再試行から一節を除外することを確認した。検索結果の送信後に場が失効した場合も受理された記録を残し、声と次の依頼は止めた。

参考に担当の8ファイルを TypeScript 5.8.3 の Compiler API で `--noEmit --allowJs --target esnext --module nodenext --strictNullChecks --skipLibCheck` 相当で検査した。既存6本の基点 `5fbdddaf` と新規2本を含む現在の診断をファイル・コード・文面・該当行で比較し、推移依存を含め108件から102件、新規0件。全体の型検査は未合格。実機での遅延や頻度、設定画面からの確認は後続で扱う。
