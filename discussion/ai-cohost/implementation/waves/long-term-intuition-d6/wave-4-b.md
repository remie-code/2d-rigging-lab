# Wave 4 B　通常会話・視覚・無言検索との共存と長時間回帰

[計画](../../orchestration/long-term-intuition-d6.md)に沿い、`apps/soul/agent/src/long-term-intuition/d6-continuity.test.mjs` に合成入力の2試験を追加。製品コードは変更していない。

- 仮想時計で8時間分を再生。毎時10秒刻みの348発言、次の開始まで130秒。計2,784発言で各回先頭7件を見送り、2,728回の照合すべてで直近8件の連番を確認した。隣接する2窓を交互に返す固定条件（z=8、しきい値0.70）で毎回の見送り・回復・発生理由が一致し、552件を配送。初回の試験では発生直後の本人発言を慣れ見送りと予想したが、既存の自己反応抑制が先に働くため期待値を修正した。
- 正本から8発言を購読し、照合・原文確認・版確認を経た一節を3画像の視覚的直観と一度だけ合流させた。発話不可を保ち、無言の検索依頼を1件渡して発話行を増やさず、次の通常応答では新着を受け取り一節を再送しないことを確認した。検索結果の受領と中断は既存試験で確認した。

リポジトリ直下から以下を実行。**120件合格、失敗・スキップなし**。索引、画像、推論先は模擬。実際の稼働時間、長時間のメモリ消費、GPU負荷、本人の反応は測定していない。Cの統合・応答時間試験は件数に含めない。

```powershell
Set-Location apps/soul/agent/src
node --test --test-concurrency=1 long-term-intuition/d6-continuity.test.mjs long-term-intuition/matcher.test.mjs long-term-intuition/runtime.test.mjs mind/long-term-conversation.test.mjs mind/long-term-thinking.test.mjs mind/fire-visual-intuition.test.mjs mind/fire-orchestrator-recall.test.mjs mind/fire-memory-input.test.mjs
```
