# Wave 3 C　閉場と Cockpit の表示

[計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [本人の終了処理](wave-2-a.md) ／ [独立レビュー](../../reviews/reflection-photo-diary/wave-3-c.md)

## 閉場時の流れ

配信と Discord で場を閉じると、発話を止めた後の転写を本人の作業部屋に用意する。本人が短期記憶の引き継ぎを試みた後、同じセッションで振り返る。開始失敗時の巻き戻しや設定変更でセッションを破棄するときは、この依頼を渡さない。進行中の振り返りに総時間の上限はない。

本人が振り返りを終えた場合だけ、そのロールの最後の保存処理に部屋を渡す。B の `readDiaryReflection` が日記のロールを照合し、本人の言葉と選んだ写真を確認する。何も選ばず、定期記録の後に会話も増えなければ追加の書き出しは不要。失敗した振り返りの出力は使わず、通常の記録を続ける。

保存と整理が済んでから一時保管を解放する。リモートの Discord では、失敗して再試行を待つ間は部屋を保持する。やり直す段階に応じ、本人の振り返りや保存済みの記録を重複して実行しない。リモートの終了通知から通常終了処理に戻るため、通常終了が待つ対象は通知の直前までとした。

既存のボタンと状態表示に「引き継ぎ中」「振り返り中」「記録中」「整理中」を表示する。警告に写真や伝言の内容を含めず、次の開場まで確認できるようにした。リモートの終了記録には、警告がある場合だけ `warnings` に固定文を入れる。専用の切り上げ操作は追加していない。

## 変更箇所と検証

Gnome C が `apps/soul/agent/src/cockpit/` の `cockpit-server.mjs`、`startup/run-cockpit.mjs`、`venue/lifecycle.mjs`、`venue/remote-close.mjs`、`venue/role-hooks.mjs`、`view-logic/discord.mjs`、`view-logic/glance-meters.mjs` を変更し、`venue/reflection-close.test.mjs` を追加した。

最終版では新規 16 件を含む 209 件が合格した。配信と Discord の各段階で処理を待たせ、二度目の閉場要求、Ctrl+C による通常終了、候補写真の読み出しと解放の順番を確認した。リモートでは退出、記録、整理で順に失敗させて再試行した。独立レビューで見つかった終了記録の警告欠落と整理例外後の二重保存は、修正前に再現を確認して回帰試験に追加した。以下は `apps/soul/agent` から実行する。

```powershell
node --test --test-concurrency=4 src/cockpit/cockpit-server-discord-b.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/cockpit-server-domain-e.test.mjs src/cockpit/cockpit-ui-discord-g.test.mjs src/cockpit/cockpit-ui-glance.test.mjs src/cockpit/view-logic/glance*.test.mjs src/cockpit/view-logic/organising-c.test.mjs src/cockpit/venue/reflection-close.test.mjs scripts/cockpit-stream.test.mjs scripts/cockpit-discord-b.test.mjs scripts/cockpit-discord-k.test.mjs scripts/discord-venue.test.mjs
node --check src/cockpit/startup/run-cockpit.mjs
git diff --check -- src/cockpit
```

設定変更は通常の終了フックと呼び出し元で確認した。実機の設定画面、運用中の配信や通話、実日記、本人による体験の評価はこの試験に含まない。
