# Wave 4 C　場の接続と検索の受け渡し

[計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [共通仕様](wave-1-c.md) ｜ [初期値の根拠](wave-3-c.md) ｜ [接続部](../../../../../apps/soul/agent/src/cockpit/long-term-venue.mjs) ｜ [場の実装](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)

[起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)から `getLongTermMemoryPlace` に現在の置き場を渡す。場が開いて正本があり、先頭ロール本人の `recall.run` と名義の一致する置き場がある時だけ利用可能。Discord は入室済みで VC が特定できる間に限る。視覚の有無は問わない。[設定](../../../../../apps/soul/agent/src/long-term-intuition/settings.mjs)は配信・Discord 別、初回 ON、発生スコアの閾値は **0.90**。明示した OFF・閾値を優先する。

## 世代と再開の条件

| 対象 | 有効性の境界 |
|---|---|
| 通常応答 | 場の開閉・正本・VC・ロール・キルで会話の世代を切り替える。同じ VC やロールへ戻っても旧応答は再開しない。 |
| 検索 | 会話に加えて記憶の利用可否・置き場の変更で接続世代 `generation` を更新。自動照合 OFF→ON や閾値変更では、通常検索をそのまま継続する。 |
| 自動照合 | `sync()` で接続・設定を再確認。再購読時は接続世代が同じでも `binding` の参照が異なるため旧通知を拒否する。発行された一節のオブジェクトをそのまま使い、非同期の `isCurrent` 前後も `isActive` を確認する。 |
| 自発の発話 | 自発 OFF ごとに別の世代を進める。OFF 中の検索や OFF をまたいだ検索は、後から ON に戻しても結果だけで発話できない。 |

- [照合側](../../../../../apps/soul/agent/src/long-term-intuition/runtime.mjs)へ `start({place,buffer,venue,roleId,generation,threshold,isActive,onOccurrence})` で購読を依頼し、通知は [推論側](../../../../../apps/soul/agent/src/mind/long-term-thinking.mjs)の `offer` に渡す。利用不可・閉場時は `stop`、サーバ終了時は `close`。版の確認中は手動応答を待たせない。
- `trackFire` は視覚、長期の順で合流し、推論中の件数を減らした後に `longTerm.settled(result)` で確定する。単独推論中に受け付けた応答は、記憶不可・長期 OFF・閾値変更時も `close(reason, canResumeDeferred)` で同じ会話かを再開時に確認する。呼びかけ等は自発 OFF も確認し、手動には自発の制限を掛けない。長期停止後に新たに届く手動は既存の `busy` 判定に従う。
- `getRecallScope(buffer)` は同じ接続の時だけ検索の権限を渡す。`recallContext` を検索係、結果の推論、写真付きの前置き予約へ引き継ぐ。正規の閉場では従来の受付停止・待ち合わせ順を維持し、受け付けた検索を最後の記録に引き渡す。診断は許可した項目だけを `onLongTermIntuition` へ渡す。

## 検証と残件

[接続試験](../../../../../apps/soul/agent/src/cockpit/long-term-venue.test.mjs)16件を含む385件合格。実際の場、照合制御、推論、検索係を使い、日記索引・判定・モデル応答・発声には合成入力を注入。単独と視覚合流、無言検索と次の手動入力での受領、待機応答の再開と失効、ロール変更、VC 再入室、キル、閉場を確認した。リポジトリ直下で実行する。

```powershell
node --test --test-concurrency=2 `
  apps/soul/agent/src/cockpit/long-term-venue.test.mjs `
  apps/soul/agent/src/long-term-intuition/settings.test.mjs `
  apps/soul/agent/src/cockpit/visual-intuition-settings.test.mjs `
  apps/soul/agent/src/cockpit/visual-thinking.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server-discord-b.test.mjs `
  apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs `
  apps/soul/agent/scripts/cockpit-venue-memory.test.mjs `
  apps/soul/agent/scripts/cockpit-stream.test.mjs `
  apps/soul/agent/src/mind/recall-photos.test.mjs
```

Wave 5 で `getLongTermIntuitionSettings` と設定変更時の `sync()` を保存・操作画面につなぎ、診断の表示を追加する。実機 GPU、稼働中の配信への接続、再起動はこの試験の対象外。
