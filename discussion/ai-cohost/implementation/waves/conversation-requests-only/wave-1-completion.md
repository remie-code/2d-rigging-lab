# Wave 1　返事を本文と依頼に分ける

[合意した境界](../../../architecture/conversation-requests-only.md)・[計画と試験表](../../orchestration/conversation-requests-only-wave-plan.md)・[独立レビュー](../../reviews/conversation-requests-only/wave-1-review.md)

第3巡で独立レビュー合格。実装を Gnome、独立検証を別コンテキストの Review-Sylph が担当した。

## 会話経路の変更

- 配信・Discord とも、身体の有無で表情の指示を足す処理を外した。固定の教えと設定画面で同じ選択を使い、思い出しの教えから間接的な言及も除いた。新規作成時、圧縮後の再注入時を確認した。手書きのロール、過去の会話、記憶は変更していない。
- 一括と逐次で同じ処理を通し、`<recall …>` と `<local_task …>` だけを本文から分ける。旧6語、旧意図と解除、未知の山括弧、不可視文字、比較式は本文のまま発話と通常の会話行に渡す。会話からの表情の送信、表情だけの返事、旧区間指定、未知タグ診断を外した。
- 一言を先に読み上げ、生成が完了したら両担当へ出現順に一度ずつ依頼する。途中停止、破棄、生成失敗、発話安全確認での停止では実行しない。生成に成功して合成だけが失敗した場合は依頼を維持する。結果を待つ間も次の会話を続けられる。
- 複数のメッセージが一つの返事になる場合、各メッセージの締めで確定した本文を渡し、依頼かもしれない部分は返事全体の終了まで保持する。文別 Decision、口パク、自律 Player、Channel の契約に変更はない。

## 境界の判断

依頼の閉じは原則として最初の `>`。比較式に見える場合だけ保留し、次の閉じがなければ最初の `>` を使う。後続の比較が複数あっても、最初の閉じを優先する。右辺は数値または単独の英字を想定し、保留した比較の右辺を次の比較の左辺には使わない。旧語彙の一覧は参照しない。

| 入力 | 依頼 | 本文 |
|---|---|---|
| `先に<recall A> 3 <a>` | `A` | `先に 3 <a>` |
| `先に<local_task x>0 かつ y<1 の行>後。` | `x>0 かつ y<1 の行` | `先に後。` |
| `先に<recall 本命A<nod>またね` | なし | `先に<nod>またね` |
| `<recall 3>2 の話>` | `3>2 の話` | なし |
| `<recall 3>2 の話` | `3` | `2 の話` |

文字列だけから、未完の比較式と正規の依頼の直後にある本文をすべて区別することはできない。最後の例では正規の依頼と後続本文を優先する。`<recall A<b 備考>` のように最初の閉じの前に独立した変数同士の比較があれば、`a<b の話` と同様に依頼内に含める。

## 変更対象

`apps/soul/agent/` 以下の22ファイル。

- 教えと起動・表示は `skills/recall.md`、`src/mind/{conversation-instructions,soul-skills}.mjs`、`src/cockpit/startup/run-cockpit.mjs`、`src/cockpit/view-logic/conversation-instruction.mjs`。
- 解析と発話は `src/mind/{recall-tag,incremental-sentence-tag-buffer,fire-orchestrator}.mjs`。
- 試験は `scripts/{cockpit,cockpit-discord-c,cockpit-discord-f}.test.mjs`、`src/cockpit/{cockpit-server,view-logic/conversation-instruction}.test.mjs`、`src/mind/{codex-session,fire-orchestrator,fire-orchestrator-recall,incremental-sentence-tag-buffer,recall-tag,soul-skills,wording-discord-c,wording-discord-f}.test.mjs`、期待値は `src/mind/fixtures/stream-wording-pin-expected.mjs`。

## 検証結果と引き継ぎ

- 第1巡の指摘は、後続の複数比較、未完の依頼と依頼内の比較、複数メッセージをまたぐ受信の3点。第2巡でこれらを解消し、第3巡で短い山括弧まで後続本文に残ることを確認した。
- `apps/soul/agent/` で前記の試験13ファイルに `src/mind/{fire-direct-audio,expression-parser}.test.mjs`、`src/cockpit/cockpit-server-discord-i.test.mjs` を加え `node --test --test-reporter=spec` で実行。実装担当・独立レビューともに第3巡で **734/734 件成功**。別途、第1巡に `src/mind/speech-sentence-motion.test.mjs` は一時領域へのハードリンクが `EPERM` となり、権限付きの再実行で **4/4 件成功**。`git diff --check` で実装差分に問題はなかった。
- 独立レビューで第1巡の224入力と第2巡の108入力を再検証し、追加1,536入力を62,016通りに分割して確認した。中間の締めを重複通知した場合も期待する本文・依頼と一致。実際の Fire と SpeechStreamer に模擬セッション・合成・無音再生器をつなぎ、会話行と依頼先の受け取りまで確認した。
- 同じ合成文に NG 語が含まれると送出前に停止する。以前から、語の途中に依頼が入ると逐次では別の2文として合成され、全文検査で停止する。文別判定なしで資源取得待ち中に停止・復帰した場合に、古い本文が合成に渡ることも独立レビューで観察した。両例とも依頼は実行されなかった。
- 書式外の連鎖比較 `<recall 5>3>2 の記録>` などでは、正常な依頼の後ろにある比較文を残す判断により、条件の一部が本文に出ることがある。
- 観察用の旧パーサー・専用試験とスクリプト、旧教示ファイル、旧定義・周辺表示・通知・診断の撤去と横断検証は Wave 2 で行う。外部サービス、実配信、実機での発音と仕草、本人による会話確認は未実施。
