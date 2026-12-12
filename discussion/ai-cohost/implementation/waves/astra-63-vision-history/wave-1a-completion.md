# Wave 1A　GPT-6.3 Astra と共有 Codex の実装・検証

[実装計画](../../orchestration/astra-63-vision-history-wave-plan.md) · [独立レビュー](../../reviews/astra-63-vision-history/wave-1a-review.md)

Soul の直接依存 `@openai/codex-sdk` と lockfile を 0.177.3 に更新した。Cockpit のロール編集と Discord CLI に GPT-6.3 Astra を追加した。候補キーは `codex-63-astra`、起動モデルは `gpt-6.3-astra`、会話ターンの effort は `low`。Astra は選択欄の末尾に追加し、既存の候補と保存値、チャッピーの初回 GPT-6.1 Sol とこーでぃーの初回 Claude (Opus 5.5) を維持した。Fast と記憶・小タスクのモデル解決には既存の規則が適用される。Apps・plugins への権限追加はない。

## Cockpit での会話と担当の引継ぎ

隔離したロール・設定・記憶を使う Cockpit を Chrome で開き、ロール編集でモデルを選んで保存した。Cockpit を終了して別プロセスで再起動し、起動時の状態とモデル欄で保存した選択を確認した。合成転写を耳の通知口へ入力して Cockpit の Fire から応答を開始し、音声合成にはループバックの無音 WAV を使った。製品が既定で解決する Soul の npm 依存の Windows x64 Codex で、`initialize` の 0.177.3、`thread/start` の実行モデル、会話ターンの effort、`turn/completed` と会話欄に表示された応答を照合した。

| モデル | `thread/start` のモデル | 会話ターンの effort | 会話欄で確認した応答 |
| --- | --- | --- | --- |
| GPT-6.3 Astra | `gpt-6.3-astra` | `low` | `ASTRA-63-426` |
| GPT-6.2 Sol | `gpt-6.2-sol` | `low` | `SOL-62-942` |

初回の隔離 Codex ホームには通常の Windows サンドボックス設定が欠け、実効権限が読み取り専用となった。記憶保存はファイル操作を拒否され、Astra では返答差分と完了項目の不一致も記録した。通常環境と同じ `[windows] sandbox = "unelevated"` を隔離側に再現した試行では、Astra の会話・終了時の記憶保存が成功し、隔離記憶にコミット `8c691d0` ができた。この試行では返答差分の不一致は再現しなかった。整理役は初回に変更なしのコミット `dc96501` を返した。再試行では同じ Astra の `low` で起動しファイル操作も成功したが、試験の120秒以内にターン完了は観測できなかった。記憶参照は実機では発火させていない。Discord CLI の設定・表示・引継ぎは合成試験で確認した。実 Discord、マイク、実際の音声認識・音声合成は今回の実機検証範囲外。一時認証ディレクトリは削除を確認した。

## Windows 小タスクの権限分離

通常と同じ Windows 設定を再現した隔離環境で、担当モデル解決、製品の小タスク起動、場の担当領域、製品既定の 0.177.3 を通した。GPT-6.3 Astra と GPT-6.2 Sol の各 `low` で合成資料の原本を読み、担当先に書いて読み戻せた。原本と先行担当先への書き込みは拒否され、ホスト側で内容の一致を照合した。

実ターンは `approvalPolicy: never` と `workspaceWrite`。書き込めるルートは担当の作業先のみで、ネットワーク禁止と一時フォルダの除外を確認した。Windows 登録情報の CORE は子環境から除去され、FAMILY は同じ値を継承し、親の両変数は保持された。旧 0.169.1 の対照ではモデルが合成コマンドの実行を見送ったため、同条件での旧版のファイル操作結果は比較できなかった。

## テストと記録

`npm.cmd test --prefix apps/soul/agent -- --test-concurrency=4` は 2,667 件すべて合格し、失敗・中断・スキップは 0 件。先行試行でタイムアウトした既存の Windows PDF テストは、全体再試行と単独試行の両方で合格した。`git diff --check` は成功。

変更は `apps/soul/agent` 内の `package.json`、`package-lock.json`、`src/mind/brains.mjs`、`src/cockpit/view-logic/health.mjs` および既存の関連テスト6ファイル。ローカルの一時ログは Cockpit が `tmp/astra-63-wave1a-cockpit-{astra,sol,config}.log`、Windows 小タスクが `tmp/astra-63-wave1a-local-task-{astra,new}-config.log`、全体再試行が `tmp/astra-63-wave1a-full-test-retry.log`、PDF 単独が `tmp/astra-63-wave1a-pdf-test.log`。
