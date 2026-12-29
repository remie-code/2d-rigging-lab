# Wave 6 C　配信と Discord の通し検証の独立レビュー

ループ 1 / 1、**合格**。実装の差し戻しなし。[担当記録](../../waves/long-term-intuition-live/wave-6-c.md)の相対リンク9件が到達し、[計画](../../orchestration/long-term-intuition-live-wave-plan.md)と対象範囲を照合した。

## 独立検証

- [共通環境](../../../../../apps/soul/agent/src/cockpit/long-term-venue-fixture.mjs)で一時ポートの実サーバー、HTTP、SSE、照合制御、長期思考、発火処理、検索係を通す。索引・応答・検索結果・音声・VC 接続は合成。[追加6件](../../../../../apps/soul/agent/src/cockpit/long-term-live.test.mjs)で両方の場について、一節を一度受け取り、検索中は話さず、次の推論で結果を受け取って沈黙または1回発声することを確認。自動照合 OFF・故障・再準備中も手動応答が完了し、閾値変更で復帰後は新しい発言だけを照合する。
- 以下の8ファイルをリポジトリ直下から再実行し、76件合格、失敗・スキップ各0件。担当の29件（追加6件・既存の場の接続16件・設定7件）を含む。

```powershell
Set-Location apps/soul/agent/src/cockpit
node --test long-term-live.test.mjs long-term-venue.test.mjs long-term-intuition-settings.test.mjs cockpit-ui-long-term-intuition.test.mjs ../long-term-intuition/runtime.test.mjs ../long-term-intuition/matcher.test.mjs ../mind/long-term-thinking.test.mjs ../mind/recall-context.test.mjs
```

[隔離ブラウザー試験](../../../../../apps/soul/agent/src/cockpit/long-term-venue.browser.mjs)は担当が実行。レビューではコードと配信・Discord 各4枚の画像すべてを確認した。合成スコア約0.962では閾値1で見送り、0.925で一節受領、無言検索、別の応答で結果受領と沈黙が表示される。稼働と索引故障も判別できる。専用の長期診断に本文は出ない。既存の検索行には検索依頼が表示される。

## 確認範囲

通常起動と終了の経路をコードで確認。旧プロセスの状態は担当の観測による。反映・実配信・実 VC での確認は未実施。実機性能と通常応答の遅延測定はそれぞれ A・B の担当範囲。
