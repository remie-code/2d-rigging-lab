# 短期記憶 Wave 2　場の開閉と記憶の独立レビュー

**第2巡で合格。ループ 2 / 2（上限 5）。** [計画](../../orchestration/cohost-short-term-memory-wave-plan.md)、[合意](../../../cognition/conversation-continuity.md)、[方式 C の実験](../../../experiments/conversation-continuity-2026-12-20.md)、[Wave 1 の結果](../../waves/cohost-short-term-memory/wave-1-completion.md)を基準とし、Wave 1 を含む作業ツリーを確認した。以下のソースは `apps/soul/agent/src/` 基準。

## 第2巡の再確認

第1巡の指摘2点は解消。Wave 2 の範囲で残る要修正事項はない。

1. `mind/fire-orchestrator.mjs` は通常・視覚・視覚優先の各経路で資源を取得した直後と、モデルへ渡す前に停止状態を再検査する。第1巡と同じ体なしの構成で、保存待ち中に KILL、KILL 後の解除、破棄をそれぞれ行い、問い合わせも再生開始も0回。別途、視覚キャプチャ中の同じ3条件も各0回。既に問い合わせた後に KILL した場合も再生開始0回。追加の自動試験は合成0回、解除後の新たな発話だけが1回再生されることも検査している。
2. `run-cockpit.mjs` は古いセッションの保存を `retireStaleSession` で待ち、`createConversationFirePreparation` が場・VC の出口・音声モードを再確認してから `applyOutputSettings` を呼ぶ。変更された Channel URL と出力機器をこの時点で反映する配線を確認。隣接テストで待ち中に変更した2値だけが適用された。

## 第1巡の差分（当時の判定は要修正）

1. **KILL 後の発話を確認した。** 設定変更時の最終保存待ちを模した未解決の Promise を `createConversationFirePreparation` の `applySettings` に渡し、実際の `createFireOrchestrator` で体なし Codex、逐次再生、架空の発話、偽エンジン・プレイヤーを使用。待ち中に KILL し、保存を解放すると、KILL 維持と解除の両方で `ask` と `player.open` が各1回呼ばれた。最終結果は `killed-inflight` でも音声が再生器に届いている。閉場した場合と、既に応答を待ってから KILL した場合はいずれも再生0回。初版の `mind/fire-orchestrator.mjs` の `askIncrementally` は演技制御があるときにだけ送信前にキャンセルを検査していた。準備中の停止は体と音声エンジンによらず尊重し、KILL を解除しても待機していた発話を復活させない試験が必要。
2. **保存待ち中に変えた出力先を取りこぼす。** 初版の `cockpit/startup/run-cockpit.mjs` の `applyFireSettings` は Channel URL と出力デバイスを更新してから旧セッションの保存を待つ。待ち中に再変更すると、受理時の設定の版と実際の接続先が異なり得る。これはコードの照合による指摘。保存待ち後に現行設定を使うか古い発話を中止し、試験を追加する。

## 設計と試験の適合

| 観点 | 確認した経路と結果 |
| --- | --- |
| ロールと場 | `run-cockpit.mjs` が Discord の一時指定を含む現在のロールを解決。`cockpit/startup/conversation-session.mjs` がその ID を読み書きに固定。会話用 Codex にだけ渡す。実際の Cockpit サーバーと模擬の入出力を組み合わせ、配信から Discord、リモート Discord の VC 退出・閉場、正常終了、空の場、再起動相当のストア再作成を確認。 |
| 保存の順序と量 | `mind/codex-session.mjs` の `compact` と `closeSession`、`mind/codex-session-memory.mjs` の `capture` と `finalize` を照合。1往復でも削除前に圧縮。自然圧縮は同じ結果を使い、追加の発言があるときだけ再圧縮。抽出・書き込み失敗後は同一結果の取得を再試行。二重終了、応答・圧縮待ち、時間切れ、保存中のリセットと新版優先を検査。 |
| 復元と失敗 | 初回送信前に Wave 1 の引用と境界を付け、現在の人格を渡す。注入失敗時は空の別スレッドを使用。初回推論の拒否は出力もツールも音声送信もなければ1回だけ再試行。出力・ツール開始後の失敗、壊れた記録、接続断、正常版維持、復元失敗後に会話が成立した場合の欠落の印、日記継続を確認。 |
| 切替と停止 | 一時音声区間は復元専用。前後の通常記録が維持される。閉場時に収録・発話の停止を保存より先に要求。設定変更で待つ間の閉場・再開場、VC 出口変更、直接音声の変更を検出。停止と出力先については第2巡で再確認。 |

## 検証結果

第2巡はルートで次の5ファイルを実行し、284件中284件合格、失敗・中止・スキップなし。短期記憶の追加17件と場の10件を含む。担当者の回帰集計と重複があるので合算していない。

```powershell
node --test apps/soul/agent/src/mind/codex-session.test.mjs apps/soul/agent/src/cockpit/startup/conversation-session.test.mjs apps/soul/agent/src/mind/fire-orchestrator.test.mjs apps/soul/agent/src/mind/fire-orchestrator-recall.test.mjs apps/soul/agent/src/mind/fire-direct-audio.test.mjs
```

第1巡は先頭2ファイルで109件中109件合格、スキップなし。両巡とも Node v24.19.0。追跡中の変更に対する `git diff --check` も成功。上記の KILL の再現はこの集計外の独立試験。追加実機試験、実データの閲覧、稼働中の場の操作は行っていない。

## 裁量と後続の確認

- 終了時は応答と保存を合わせて既定60秒で打ち切る。保存と復元の失敗時は正常版を守り、日記に続ける。直接音声の完全な継続と同一ロールの並行運用は計画の対象外。
- 保存の予約は既に開始した処理を無効化する。開場中の注入待ちでストアを直接リセットし、その後に別の途中保存を新規に開始すると、その新規保存は可能だった。Wave 3 の操作では閉場中に限るという合意を守る必要がある。
- 本人・配信者への通知、閉場中の確認操作は Wave 3 で検証する。方式 C の実推論に対する振る舞いは Wave 1 での観測に限り、実際の製品経路の再起動、長時間の遅延と画像由来の知識は Wave 4 に残る。
