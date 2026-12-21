# Wave 4　新しいプロセスに会話を引き継げるか

[計画](../../orchestration/cohost-short-term-memory-wave-plan.md) ・ [合意と本人確認の観点](../../../cognition/conversation-continuity.md) ・ [独立レビュー](../../reviews/cohost-short-term-memory/wave-4-review.md)

第1巡で実装・統合試験の独立レビューに合格した。レビュー担当の再実行は9ファイル222件が全て合格。実機の記録とプローブの条件を照合し、同じ実機試験の追加実行はしていない。数日を通した本人確認は残っている。

## 実機で分かったこと

同じロールは、最初の配信で待ち合わせを湖から灯台に変えたことを次の Discord で答えた。さらに再配信では、その場で決めた17時を相手の名前と行き先に対応させて答えた。別ロールが途中で同じ看板の番号を聞かれると「不明」と答えた。以前の「次は指定の言葉だけを返す」という依頼は再実行しなかった。

[最初の実験](wave-1-completion.md)で画像名が答えの手掛かりになり得たため、今回はメタデータのない合成 PNG を作り、製品が付ける無関係のファイル名を使用。最初の配信でだけ看板を見せた。Discord で背景の黄色とランダムな5桁の番号を両方答えた。全5回の保存で、画像項目がなく、圧縮結果中の通常のメッセージに色と番号が含まれないことを検査した。画像自体を後で取り出せることや、不透明な圧縮項目から画像由来の情報が消えることを意味しない。

## 条件と計測

Gnome A が試験を集約し、`apps/soul/agent/scripts/probe-short-term-memory-product.mjs` を追加した。リポジトリのルートで `node apps/soul/agent/scripts/probe-short-term-memory-product.mjs --live` を実行。試験後に専用台帳を排他的に新規作成し、エラー出力を定義済みの検査名に限定する変更を行った。計測条件は同じ。変更後は構文を確認した。

同梱 Codex 0.177.3、GPT-6.3 Astra、effort low、1系列。区間ごとに別の Node プロセスと App Server を起動した。製品の `BRAINS`、`createCodexSession`、`conversationMemoryOptions`、`createCockpitShortTermMemory`、ロール別保存を通した。短い架空の人格と場の指示を使い、ツール利用を禁じた。実際の配信や通話には接続していない。専用の保存先と台帳を使い、各終了後に台帳が空であること、最後に対象ロールを消しても他ロールの記録が変わらないことを確認した。台帳が空でも、既存の履歴掃除で全ファイルが消えた保証にはならない。

初答と次の応答は最初のテキスト断片までの時間／応答完了までの時間。単位は秒。各区間の最初の質問にはスレッド作成が含まれ、接続の初期化は別に計測した。終了時間には最終圧縮、保存、後片付けが含まれる。

| 区間 | 初期化 | 初答 | 次の応答 | 終了 | 最終保存の本文／ファイル全体 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 配信 A | 0.384 | 4.788／4.902 | 3.018／3.185 | 5.574 | 4,963／5,213 B |
| 別ロール B | 0.294 | 4.373／4.439 | — | 3.713 | 3,744／3,975 B |
| Discord A | 0.293 | 4.614／4.865 | 2.093／2.211 | 6.118 | 6,079／6,365 B |
| 再配信 A | 0.301 | 5.273／5.355 | 3.112／3.216 | 5.110 | 6,552／6,874 B |

最初の配信では最初の応答後に製品の圧縮処理を明示的に起動し、6.605秒で途中保存した（本文3,906 B、ファイル4,143 B）。続けて約束を変え、閉場時に再圧縮した。以後も復元・最終保存の通知を調べた。

Discord と再配信の初答は、同一区間内で次の応答が出始めるまでと比べてそれぞれ2.521秒、2.161秒長かった。初答には複数の事実を尋ね、次は「了解」とだけ答えるよう求めた。スレッド作成と質問の違いがあるため、差を復元だけの所要時間としては扱えない。音声の再生開始までは測定していない。

## 模擬と回帰

`apps/soul/agent/src/mind/codex-session.test.mjs` に「短期記憶: 製品」で始まる統合試験を追加した。模擬 App Server と実際の保存層、役の固定、通知を接続。保存失敗、復元拒否、旧版の維持、次に引き継げた時点の日本時間での案内、日記を読む判断を本人に委ねること、リセット後に案内が消えることを確認した。[場の開閉と停止](wave-2-completion.md)と[画面・リセット操作](wave-3-completion.md)は各 Wave の証拠も併用する。

`apps/soul/agent` から次の15ファイル431件と演技試験4件で合計435件が合格。演技記録は制限下でファイル操作が拒否されたため、承認を得た個別実行で確認した。

```powershell
node --test src/mind/speak-now.test.mjs src/mind/speak-now-decisions.test.mjs src/mind/neutral-judge.test.mjs src/mind/memory.test.mjs src/mind/recall.test.mjs src/mind/recall-tag.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-direct-audio.test.mjs src/ears/direct-audio-history.test.mjs src/mind/context-compactor.test.mjs src/mind/codex-session.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/startup/short-term-memory.test.mjs src/memory/short-term-memory-store.test.mjs
node --test src/mind/speech-sentence-motion.test.mjs
```

## 残る確認

- 数日後も自然に話が続くか、予定を変更した後に最新の予定と以前の好みを区別できるか、何気ない出来事に自分から触れるかは、本人と一緒に観察する。今回の正答は直接尋ねた結果。
- 実際の長時間配信での応答時間・保存量の推移、PC 自体の再起動や電源断、実際の Discord 通話・音声出力は未確認。直接音声の一時スレッドは読込み専用。同じロールの並行運用は対象外。
- Codex 内部形式の互換性は保証されない。保存先が使用不能なら失敗の印も残せない。Wave 1 の初回調査の架空スレッド1件は削除成否が不明。実運用の履歴を探してはいない。
