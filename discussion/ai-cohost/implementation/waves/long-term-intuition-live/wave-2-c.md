# Wave 2 C　場別設定、診断と合成入力

[計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [受け渡し仕様](wave-1-c.md)

## 共通 API

- [settings.mjs](../../../../../apps/soul/agent/src/long-term-intuition/settings.mjs) の `normalizeLongTermIntuitionSettings(value)` は `stream`、`discord` それぞれに `{ enabled: true, threshold: 0.6 }` を初期値として持つ。明示した `false` と 0〜1 の閾値を保持。閾値は上位候補の寄与を合わせた発生スコアに使う比較値で、低いほど敏感になる。
- `resolveLongTermIntuitionSettings(settings, { venue, memoryAvailable })` は保存する値に `eligible` と `reason` を加える。明示 OFF は `disabled`、現ロールの記憶利用を確認できなければ `memory-unavailable`。呼び手は現ロールの検索権限と置き場の両方を確認して渡す。判定は自動照合の可否に限り、自発発話や通常検索の権限は変えない。
- [diagnostics.mjs](../../../../../apps/soul/agent/src/long-term-intuition/diagnostics.mjs) の `longTermIntuitionDiagnostic(event)` は既知の `kind` と非負の整数時刻 `atMs` があれば新しいオブジェクトを返す。なければ `null`。場、世代、発言番号、発生・依頼・Fire の番号、所要時間と段階別の許可項目だけを写す。文字列は定型値に限定し、ロール名、話者 ID、本文、パス、例外を含めない。
- [fixtures.mjs](../../../../../apps/soul/agent/src/long-term-intuition/fixtures.mjs) の `createLongTermIntuitionFixture({ venue, roleId, generation })` は `scope`、同時刻を含む3発言の `utterances`、日記の `experience`、配送試験用の `occurrence` を返す。発生は合成で、モデルの予測を表さない。

| 診断の種類 | 区別する状態・段階 |
| --- | --- |
| `settings`、`status`、`worker`、`index` | 設定値と利用可否、準備中・稼働・縮退・停止・故障。Ruri の GPU 実行は `cuda`、CPU 代替は `degraded` と `cpu`。索引は `initial`、`update`、`rebuild` と更新件数。 |
| `observation`、`candidate`、`skipped`、`occurred` | 入力不足で未成立、候補、正常な見送りと理由、発生。観測時刻と照合完了時刻を分ける。 |
| `pending`、`received`、`discarded`、`recall`、`speech` | 保留、一節の合流・単独受領、破棄、検索依頼から結果受領までの段階、発声・無言・中断等。前置き予約は受領に数えない。 |

## 検証と残件

リポジトリ直下、Node.js v24.19.0 で14件中14件合格。設定4件、診断6件、合成入力4件。配信・Discord の両方で転写の正本と [B の購読処理](../../../../../apps/soul/agent/src/mind/long-term-conversation.mjs)を通し、同時刻の順序、話者の区別と合成入力の一致を確認した。

独立レビュー後、合成入力の経験・版・断片にそれぞれ異なる架空の64桁の小文字16進値を使い、[日記索引](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)の `isCurrent` が要求する形式を検査した。実在する日記との一致は試験対象外。

```powershell
node --test apps/soul/agent/src/long-term-intuition/settings.test.mjs apps/soul/agent/src/long-term-intuition/diagnostics.test.mjs apps/soul/agent/src/long-term-intuition/fixtures.test.mjs
```

この試験では GPU・CPU の実処理や障害復旧を走らせていない。場への接続と失効は Wave 4、設定保存、Cockpit の表示・操作と診断の統合は Wave 5 に残る。

## Wave 3 の再生資料候補

C の事前集計では、ローカルの `apps/soul/agent/tmp/speech-intent-motion/*.json` 29,259件のうち `decisionInput.recentConversation` が空でなく `recordedAt` が有効なものは28,269件。時刻順に5分を超える空白で区切ると、最長群は2026年12月26日 04:24 UTC から約296分、1,329件、重複除外後733窓。12月10日は263分555窓、12月20日は261分643窓の群もある。

[会話窓の生成](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)はゲーム画面の行を除き、重なりのある直近会話を使う。発言ごとの確定時刻と場 ID がなく、無発話時を含む全記録や厳密な30秒窓は復元できない。ローカルで近似再生と偏りの確認に用いる候補であり、録画全体の結果や実際の時間当たりの発生率は示せない。
