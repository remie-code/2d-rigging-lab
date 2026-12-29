# Wave 6 C　配信と Discord の通し検証

[計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [場の接続と権限](wave-4-c.md) ｜ [保存・表示・診断](wave-5-c.md)

**配信と Discord の両方で、無言の検索から結果を受け取って黙る経路と、結果を受け取って話す経路を確認した。** 検証用のローカルサーバーでの結果。既定ポートの旧プロセスはそのまま維持し、実配信や実際の VC での本人確認は行っていない。

## 場から本人への受け渡し

[共通の試験環境](../../../../../apps/soul/agent/src/cockpit/long-term-venue-fixture.mjs)は一時ポートで実際の CockpitServer を起動し、場の正本、購読、照合制御、長期思考、発火処理、検索係を通す。会話・日記索引と一節・判定・モデル応答・検索結果・Discord 接続・デバイス・GPU 状態は合成。発声は呼び出しだけを記録し、実音声を出さない。設定はメモリー上に保持する。

[通し試験](../../../../../apps/soul/agent/src/cockpit/long-term-live.test.mjs)は配信と Discord で各3件、計6件合格。実際の HTTP と SSE で次を確認した。

- 閾値0.925を保存後、単独の推論入力に日付・出典・一節を一度だけ含める。検索中の発声はゼロ。結果受領後に沈黙または1回の発声を選べる。発生・検索・応答の各番号で、一節を受領した推論と結果を受領した次の推論を照合した。
- 自動照合 OFF、索引の故障、閾値変更による再準備の各段階で手動応答が完了した。復帰後は新しい2発言だけを照合し、一節を受け取った。
- Wave 4 の場の変更・キル・視覚合流・自発 OFF と、Wave 5 の設定復元・保存失敗・状態通知は既存試験を再利用。下の1本目ではこれらの接続16件と設定7件を含む29件が合格した。

## ブラウザーからの確認

[隔離 Chromium と実サーバー](../../../../../apps/soul/agent/src/cockpit/long-term-venue.browser.mjs)で配信・Discord 各1件合格。合成スコア約0.962で閾値1のときは正常な無発生、0.925では一節受領、無言検索、結果受領まで進み発声ゼロ。OFF→ON 後に索引故障を表示した。新しい長期診断行と診断イベントには検索依頼・結果・日記の本文を含めず、別系統の既存 `recall-step` 行には従来どおり合成の検索依頼を表示する。UI 担当が `tmp/cockpit-long-term-venue/` の画像8枚を目視確認した。

リポジトリ直下で再現する。ブラウザー試験には既存の Playwright と Chromium を使い、検証用サーバー以外への通信を遮断する。

```powershell
node --test `
  apps/soul/agent/src/cockpit/long-term-live.test.mjs `
  apps/soul/agent/src/cockpit/long-term-venue.test.mjs `
  apps/soul/agent/src/cockpit/long-term-intuition-settings.test.mjs
node apps/soul/agent/src/cockpit/long-term-venue.browser.mjs
```

## 稼働中の環境と反映

C 担当が読み取りだけで調べた時点では、既定の8181番で12月22日から既存の Cockpit が待ち受けていた。`GET /api/state` は200で `stream.phase` は `closed`、`experience`・`connection`・`vcName`・`openedAtMs` はすべて null。`longTermIntuition` はなく、`GET /api/long-term-intuition` と `GET /api/remote-venue` は404。既定ポートに開いた配信・VC・リモートの場はなく、他ポートの Node 待受にも Cockpit または discord-venue に該当するコマンドは見つからなかった。

旧プロセスへの反映は未実施。既定ポートは使用中で、ブラウザーの再読込だけではサーバーは更新されない。次回の通常起動では、場が閉じていることを再確認し、元の端末で Ctrl+C を一度だけ押して終了を待つ。終了中に繰り返すと強制終了する。[start-cockpit.cmd](../../../../../start-cockpit.cmd) または `apps/soul/agent` の `npm run cockpit` が [scripts/cockpit.mjs](../../../../../apps/soul/agent/scripts/cockpit.mjs) を経て[起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)を読み直す。設定の準備と実機測定は A 担当の `wave-6-a.md` を参照。
