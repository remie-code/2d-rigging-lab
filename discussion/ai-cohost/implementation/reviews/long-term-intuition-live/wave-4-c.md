# Wave 4 C　場の接続と検索の独立レビュー

ループ 2 / 2、**合格**。[担当記録](../../waves/long-term-intuition-live/wave-4-c.md)・[共通仕様](../../waves/long-term-intuition-live/wave-1-c.md)・[初期値の比較](../../waves/long-term-intuition-live/wave-3-c.md)を、[起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)、[場の管理](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)、[接続部](../../../../../apps/soul/agent/src/cockpit/long-term-venue.mjs)と A・B の呼び出し先に照らした。

1. 初回は単独推論中に受け付けた手動応答が、同じ配信で記憶が使えなくなると `inactive` で失われた。合成の索引と応答を使った Cockpit の `POST /api/fire` でも再現し、差し戻した。
2. 修正後は長期 OFF・閾値変更・記憶不可でも、同じ会話で待っていた手動応答を一度だけ再開する。キルと復帰、同じ VC への再入室、ロール交代と復帰を挟むと再開しない。自発 OFF と再 ON を挟む場合は自動応答の権限を戻さない。旧 VC の予約済み検索結果も再入室後の手動入力には含まれず、受領0件・破棄1件を別途確認した。

## 接続と検証

- 配信・Discord の初回は ON、発生スコアの閾値は0.90。先頭ロールの検索口と名義の合う置き場を確認し、視覚の有無から独立して購読する。長期だけを切り替えるときは通常検索の接続世代を維持し、再購読前の自動照合の通知を `binding` の交代で無効にする。
- 版確認中の通常応答、視覚との合流、単独推論、検索結果の前置き予約と推論への受領を確認した。自発 OFF 中の無言依頼から結果が戻っても、それ自体で声は出ない。診断へ渡す前に項目を制限する。
- 独立再実行は接続16件を含む145件合格、失敗・スキップ各0件。担当記録の385件とは重複する。リポジトリ直下から以下で再現できる。

```powershell
Set-Location apps/soul/agent/src
node --test cockpit/long-term-venue.test.mjs long-term-intuition/settings.test.mjs long-term-intuition/runtime.test.mjs long-term-intuition/matcher.test.mjs mind/long-term-thinking.test.mjs mind/recall-context.test.mjs mind/fire-orchestrator-recall.test.mjs mind/fire-visual-intuition.test.mjs mind/recall-desk.test.mjs
```

設定保存・操作時の同期と診断表示は Wave 5。合成試験と起動コードの確認に限り、稼働中の場・実日記・実機 GPU には接続していない。実環境でのモデル起動と通常応答への遅延は後続で確認する。
