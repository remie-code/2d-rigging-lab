# Wave 2　場の開閉と Codex の短期記憶

[計画](../../orchestration/cohost-short-term-memory-wave-plan.md) ・ [前段の実機試験](wave-1-completion.md) ・ [独立レビュー](../../reviews/cohost-short-term-memory/wave-2-review.md)

## 分担と受け渡し

`apps/soul/agent` 以下で、会話用 Codex を作る時点のロールを固定した。`shortTermMemory` には読出しと保存予約、後続の通知のための口を渡す。直接音声の一時スレッドには読出しだけを渡す。日記、Recall、判定を担当する別のセッションには渡さない。

- Gnome A が `src/mind/codex-session.mjs`、`codex-session-memory.mjs`、`codex-session.test.mjs` を担当。新スレッドで初回入力前に復元する。注入や初回の推論が失敗したときは、二重実行の危険が低い場合に限り新規スレッドで一度だけ再試行する。既に出力・ツール実行・音声送信が始まった場合や成否不明の通信断では自動再送しない。復元できなかった場の会話で正常版を上書きせず、新たな会話が成立したときは欠落の印を残す。
- 既存の圧縮が成功したらその結果で途中保存する。終了時には進行中の応答と圧縮を待つ。新しい発話があれば再圧縮し、書き込みだけの失敗は同じ圧縮結果を再利用する。空、保存済み、直接音声は再保存しない。最終保存の機会を設けた後で履歴を掃除する。待機と最終保存は既定で計60秒まで。
- Gnome B が `src/cockpit/startup/run-cockpit.mjs`、`conversation-session.mjs` と隣接テストを担当。配信、Discord、リモート Discord は共通の場の開閉を通る。通常終了や途中の設定変更でも `dispose()` の完了を待つ。VC 一時退出で場は閉じない。保存を待っている間に場、VC の接続、音声モードが変わったら前の入力を新しい接続に渡さない。

## 独立レビューと修正

第1巡で、設定変更に伴う最終保存の待機中に KILL や KILL 後の解除を行うと、体なしロールの発話が始まることを再現した。出力先と Channel の変更も待機中に取りこぼす可能性があった。B が `src/mind/fire-orchestrator.mjs` で待機後と問いかけ直前に中止を確かめ、出力先の適用を待機後に移した。KILL、KILL 後の解除、dispose に対し、修正前は問い合わせ・合成・再生開始がそれぞれ1回、修正後は全て0回。解除後に新しく始めた発話だけが1回再生された。

第2巡で2点の解消を確認し、独立レビューは合格。レビュー担当の再実行は5ファイル284件、全て合格。

## 再現と判定

`apps/soul/agent` から実行。重なる試験があるため件数の合算はしていない。

```powershell
node --test src/mind/codex-session.test.mjs src/mind/codex-short-term-memory.test.mjs src/memory/short-term-memory-store.test.mjs
node --test src/mind/fire-orchestrator.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/fire-direct-audio.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/startup/conversation-audio-mode.test.mjs src/memory/short-term-memory-store.test.mjs src/cockpit/cockpit-server-discord-i.test.mjs src/cockpit/cockpit-server-discord-b.test.mjs scripts/cockpit-stream.test.mjs
node --test --test-name-pattern="頭の作り直しの結線|Codex の fast の結線|圧縮の目安の結線|体なしの結線|ロールの編集の結線" scripts/cockpit.test.mjs scripts/cockpit-role-edit.test.mjs
```

- A の追加17件は全て合格。関連122件で121件合格、ハードリンクの1件は環境制約でスキップ。対象の抽出処理は変わらず、Wave 1 の別実行で合格。途中保存後の再接続、復元失敗、保存中のリセット・新旧逆転、時間切れ、応答と終了の競合を含む。
- B の追加10件を含む279件と既存の結線5件が合格。実際の場の管理、通常終了、リモート HTTP、抽出と復元、保管処理を、架空の履歴・模擬デバイス・日記の書き手で確認。再起動と異常終了はセッションと保存層を作り直して模擬した。

## 未確認と引き継ぎ

- 単独の `tsc --allowJs` では従来のテスト、`fire-direct-audio.mjs`、`llm-session.mjs` に診断があり、全体の成功は確認できていない。
- リセットは閉場中に限定する。意図的に開場中のリセットを呼び出した後で新たに始まる圧縮には、以前の予約の無効化は適用されない。並行運用は対象外。
- 動作確認は通常の Cockpit の会話経路として扱った。本人と操縦席への通知、操作は Wave 3、実機での統合と比較は Wave 4。
