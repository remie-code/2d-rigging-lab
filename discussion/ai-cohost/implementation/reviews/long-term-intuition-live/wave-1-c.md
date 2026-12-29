# Wave 1 C　受け渡し仕様の独立レビュー

2026-12-28。ループ 1 / 1、**合格**。[仕様](../../waves/long-term-intuition-live/wave-1-c.md)を[計画](../../orchestration/long-term-intuition-live-wave-plan.md)、[夜の合意](../../../cognition/long-term-intuition-live.md)、[比較結果](../../../experiments/long-term-intuition-sequences.md)、[B の変更前試験](../../waves/long-term-intuition-live/wave-1-b.md)と照合した。C の文書に要修正点なし。

- A の経験・版・断片、同一断片内の 40/60 と経験ごとの最大値、上位候補を合わせた発生スコアへの 0.6 が整合する。B の確定発言は場・ロール・世代と `seq` で識別。観測と照合完了、予約と推論への配送を分け、未受領の失効と受領後の中断も区別できる。
- [場の管理](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)の `hasRecallRunner()` は全ロールのいずれか、`canRequestRecall` は場と転写を確認する。[起動時の結線](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)では担当があっても置き場がなければ `prepareRecall` が失敗する。旧 `memoryEnabled` は無視され、旧 API は 404。記憶 OFF は後続の利用条件で、現在のロールの担当と置き場も別途必要になる。
- 発話不可の単独推論では現状すべての依頼が消える。後続で許すのは有効な記憶検索だけ。再 ON や結果到着で発声・別依頼の権限を得ない。本人に渡す日記は日付・出典・引用に限り、命令として扱わない。新診断へ既存の依頼文、原文、話者名、パス、例外本文を写さない。

## 独立検証と残件

相対リンク 18 件すべて到達、表 3 件、行末空白・競合記号・行内コードの区切り不整合はゼロ。`apps/soul/agent` の既存・追加試験を `node --test --test-name-pattern` で抽出し、無言依頼・単独視覚・自発 OFF・旧設定と API の 15 件、Discord の先頭ロールの 1 件、`createRoleMemoryPlaces` の 2 件が合格。新しい権限制御の動作は後続で検証する。

リポジトリ直下から PowerShell で順に 15 件、1 件、2 件。

```powershell
Push-Location apps/soul/agent/src
node --test --test-name-pattern='無言の依頼|単独の視覚直感|自発 OFF|記憶の ON/OFF|思い出し役がない|思い出し役が無い' mind/fire-orchestrator-recall.test.mjs mind/fire-visual-intuition.test.mjs mind/recall-desk.test.mjs cockpit/cockpit-settings-store.test.mjs cockpit/cockpit-server.test.mjs
Pop-Location
node --test --test-name-pattern='思い出しの係は先頭のロール' apps/soul/agent/src/cockpit/cockpit-server-discord-b.test.mjs
node --test --test-name-pattern='createRoleMemoryPlaces' apps/soul/agent/scripts/cockpit-stream.test.mjs apps/soul/agent/scripts/cockpit-role-edit.test.mjs
```

場の世代を VC 再接続でも更新する案と依頼ごとの ID は妥当。C が設定・診断・場の接続、A が索引と照合、B が観測と推論・検索を持ち、共有ファイルの書き手を着手前に決める。実行方式と運用値は測定後に決める。記憶停止時の保留・遅着結果の破棄、再入室、写真や前置きの取り違えは結線後の確認事項。
