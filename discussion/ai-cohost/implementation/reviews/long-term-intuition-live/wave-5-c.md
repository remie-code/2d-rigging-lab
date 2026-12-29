# Wave 5 C　操縦席の設定・診断・表示の独立レビュー

ループ 2 / 2、**合格**。[担当記録](../../waves/long-term-intuition-live/wave-5-c.md)・[共通仕様](../../waves/long-term-intuition-live/wave-1-c.md)・[場の接続](../../waves/long-term-intuition-live/wave-4-c.md)と差分を照合した。担当記録の相対リンク12件はすべて到達。

1. キル中の閾値保存で停止理由が閉場に変わり、キルのまま閉場するとキル中の表示が残ることをローカル HTTP で再現し、差し戻した。Discord は開場中の VC 未接続も表示から分かるよう修正を依頼した。
2. [状態管理](../../../../../apps/soul/agent/src/cockpit/long-term-intuition-control.mjs)がキル中の場を購読と別に保持。キル中に0.925を保存してもキル中を維持し、OFF で設定停止、ON でキル中、閉場で閉場に戻ることを確認。保存せず閉じる経路でも解消。Discord の状態欄とログに VC 未接続の可能性が表示される。

## 独立検証

- 配信と Discord は初回 ON・0.90。明示 OFF と0.925を場別に保存・復元し、他の設定を保持する。失敗時は購読と版を保ち、遅い保存応答で後続の稼働通知を巻き戻さない。
- 索引準備、稼働中の見送り、CPU 代替、故障、停止を区別する。専用 SSE と表示の両方で本文・依頼・任意の例外を除外し、候補、発生、一節の受領、検索結果の予約と受領、発声有無を確認。別途、受信が滞るクライアントでは観測・候補・見送りだけを省き、発生や受領は送ることも確認した。
- リポジトリ直下から以下の10ファイルを再実行し、174件合格、失敗・スキップ各0件。担当の広範囲の回帰試験とは重複する。

```powershell
Set-Location apps/soul/agent/src/cockpit
node --test long-term-intuition-settings.test.mjs long-term-venue.test.mjs cockpit-settings-store.test.mjs cockpit-ui.test.mjs cockpit-ui-comment.test.mjs cockpit-ui-speak-now.test.mjs cockpit-ui-long-term-intuition.test.mjs cockpit-ui-visual-intuition.test.mjs visual-intuition-settings.test.mjs ../long-term-intuition/diagnostics.test.mjs
```

[ブラウザー試験](../../../../../apps/soul/agent/src/cockpit/settings-long-term-intuition.browser.mjs)の最終画像33枚のうち配信・Discord 各3幅の計6枚を目視。320幅の未接続・編集中、360幅の稼働・故障、1280幅のログ・エラー詳細で新設欄の重なりや横はみ出しは見られなかった。ブラウザー自体は担当が実行し、独立確認は試験コードと画像による。実配信・実機 GPU・本番設定は使用せず、実環境での通し確認は Wave 6 に残る。
