# Wave 5 C　別の会話で絵日記の写真を見返す

[5 Wave の計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [同梱版の合成試験結果](wave-5-live.json) ／ [独立レビュー](../../reviews/reflection-photo-diary/wave-5-c.md)

**新しい会話で、日記の文章に残っていなかった 2 枚の写真の数字を順番どおりに読めた。** 同梱版の試験は架空のサキとミオのカードゲームで行った。運用中の場、実日記、Player は使っていない。本人がこの時間をどう感じるかの確認は別に残る。

## 同梱版の実機試験

Windows の同梱 Codex と GPT-6.3 Astra を使った。実際のモデル応答を待つ間、別の Gnome が独立した一時領域で複数回圧縮や異常終了を検証した。Orch-Sylph C が両方の結果をまとめた。

1. READY、VICTORY、NEXT の合成 JPEG を 3 枚用意した。写真ごとに無作為な 8 桁の数字を右下に水色で描いた。最初の会話では、一枚も出していないのに勝った手札に注目してもらった。ここで数字を質問していない。
2. 短期記憶を引き継いだ後、同じスレッドで振り返った。写真の選択や枚数は指定していない。本人は VICTORY と NEXT の 2 枚を選んだ。
3. 書き手が合成日記を保存した後に、試験では候補を先に消し、日記の Git のみに頼って整理と照合を行った。整理役は `card-game/2026-12-27.md` を `card-game/2026/12/2026-12-27.md` に移した。保存前の候補と、整理前後に日記から読んだ 2 枚のバイト列が一致した。通常の閉場では [保存と整理が両方終わってから候補を解放する](wave-3-c.md)。
4. 思い出し役にその日の写真を頼み、自発発言をオフにしたときの保留経路で新規スレッドへ届けた。別の空の短期記憶を用意し、過去の会話の注入がないこと、App Server に実際に届いた画像のハッシュと順序、回答時にコマンドや画像閲覧ツールを使っていないことを確認した。
5. 日記、要約、質問などの文字情報に正解が含まれないことを調べ、「あのカードゲームの写真、右下の水色の数字は何だった？」と質問した。実際の回答は次の 2 行で、両方とも一致した。

```text
38525734
85786517
```

### 実測時間と使用量

初回の実機実行で成功した。モデルは振り返りで Medium、通常の会話では製品の Low。入力欄にはキャッシュ分も含む。

| 段階 | 秒 | 入力 | うちキャッシュ | 出力 |
|---|---:|---:|---:|---:|
| 最初の会話 | 6.555 | 10,539 | 0 | 43 |
| 短期記憶の引き継ぎ | 5.604 | 0 | 0 | 0 |
| 同じ本人の振り返り | 25.906 | 78,998 | 73,318 | 492 |
| 最後の書き手 | 34.421 | 70,369 | 57,852 | 551 |
| 整理 | 56.032 | 74,522 | 68,676 | 1,830 |
| 思い出し | 28.597 | 79,334 | 72,506 | 524 |
| 別の会話で回答 | 4.753 | 10,379 | 0 | 11 |
| 準備・掃除を含む全体 | 162.349 | 324,141 | 272,352 | 3,451 |

合計 327,592 トークン。App Server が通知したスレッドの累計差分を使った。引き継ぎの 0 は観測した差分であり、内部処理の使用量までは分からない。今回の所要時間は合成資料での 1 回分。整理は検証のため明示的に実行した。

書き手で 6 件、整理で 5 件、思い出しで 5 件の警告があった。初回は件数だけを記録したため内訳は不明。各処理の完了と 2 枚の配送は確認できた。試験後にスクリプトを更新し、以後は警告の種別も数え、短期記憶の保存結果は引き継ぎの契機だけを記録する。更新後に実機試験は繰り返していない。

保存した [合成試験結果](wave-5-live.json) は初回の記録から必要な項目を抽出し、スレッド ID は SHA-256 の先頭 12 桁で示した。終了時に専用のスレッド台帳が空であることを確認した。OS 全体に痕跡がないかどうかは調べていない。

## 複数回圧縮と長時間相当の負荷

`src/mind/codex-session.test.mjs` の模擬 App Server で、無言の 256 ターンを 64 ターンずつ 4 区間に分けた。途中圧縮 3 回、最終引き継ぎ 1 回を経て、256、1、128、193 枚目をこの順に選んだ。一時 Git への保存、整理による本文の移動、候補削除を経て、別セッションの入力枚数は通常時 0、思い出し時 4、次の通常時 0。選択順と元のバイト列が一致した。短期記憶に伝言や画像は混入しなかった。

1 枚 64 KiB の合成バッファで測定した。1,440 枚は時計を 10 秒ずつ進めた 4 時間相当の一括投入。受付時間は非同期保存を依頼するまでを測った。実際の配信中の描画や音声処理への影響は未測定。

| 条件 | 受付時間の 99 パーセンタイル | 受付時間の最大 | そのほかの測定 |
|---|---:|---:|---|
| 256 枚の模擬会話 | 0.0170 ms | 0.1004 ms | 会話と途中圧縮 376.5 ms、引き継ぎと振り返り 202.3 ms、Git 保存・整理・掃除 3,613.0 ms |
| 1,440 枚の一括投入 | 0.0265 ms | 1.9462 ms | 生成と受付 58.8 ms、保存と索引 1,418.1 ms、検査と掃除 347.1 ms |

## 強制終了で残るもの

`src/mind/reflection-workspace.test.mjs` と `src/test-support/interrupted-reflection.mjs` で試験専用の子プロセスを作り、部屋を準備したところでその子だけを強制終了した。OS の一時領域に会話、写真、写真一覧、本人の選択結果が残った。試験で作った親フォルダだけを除去し、消失を確認した。

**強制終了で残った部屋の自動回収は未実装。** 通常の閉場か Ctrl+C を 1 回押して完了を待つと、通常の片付けを通る。稼働中の場や所有者が分からない部屋を消さないよう、ほかの部屋の探索や一括回収は行っていない。自動回収には部屋の所有者とプロセスの世代を識別する方法が必要になる。

## 再現と回帰

`apps/soul/agent` で実行。同梱版の試験は ChatGPT の利用枠を使う。本人が何も選ばない回は `no-selection` として区別する。既定の台帳や記憶を使わず、専用の一時ルートに合成データを置く。

```powershell
node scripts/probe-photo-diary-recall.mjs --live
```

オフラインの回帰は 18 ファイル 507 件中 503 件が合格。隔離環境でリンクを作れず省略された 4 件は通常権限で対象を絞り、親試験とともに合格した。別の Cockpit 試験 15 件を含め、重複を除く 522 件が合格した。配信・Discord での閉場、無選択、記録障害、通信断、即時・保留・場の切り替えを含む。最後のコマンドは負荷と強制終了に関する 3 件の再測定。

```powershell
node --test --test-concurrency=2 src/mind/codex-session.test.mjs src/mind/reflection-workspace.test.mjs src/mind/diary-reflection.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/fire-visual-intuition.test.mjs src/mind/recall-photos.test.mjs src/mind/recall-desk.test.mjs src/mind/recall.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/venue/reflection-close.test.mjs src/cockpit/cockpit-server-discord-b.test.mjs src/cockpit/visual-thinking.test.mjs src/cockpit/cockpit-ui-recall.test.mjs scripts/cockpit-stream.test.mjs scripts/cockpit-discord-b.test.mjs scripts/cockpit-discord-k.test.mjs scripts/discord-venue.test.mjs
node --test --test-name-pattern="file substitution|hard-linked output|directory junction" src/mind/reflection-workspace.test.mjs src/mind/diary-reflection.test.mjs
node --test --test-name-pattern='思い出し|recall photo' src/cockpit/cockpit-server.test.mjs
node --test --test-concurrency=1 --test-name-pattern="photo diary: 256|forced process|four hours" src/mind/codex-session.test.mjs src/mind/reflection-workspace.test.mjs
```

オフラインの試験ファイルと依存先を含む型検査は未合格。TypeScript 5.8.3 の `createCompilerHost` で今回の試験追加前後を比較すると、いずれも 152 件で新規診断は 0 件だった。[Wave 4 の製品コードの型検査](wave-4-a.md#型検査の比較)とは対象が異なる。
