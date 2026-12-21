# Wave 4　短期記憶の統合と回帰の独立レビュー

第1巡 / 全1巡。**製品の統合・回帰は合格**。本人が数日使ったときの自然さは未判定。

[承認済み計画](../../orchestration/cohost-short-term-memory-wave-plan.md)・[会話と合意](../../../cognition/conversation-continuity.md)・[方式Cの実験](../../../experiments/conversation-continuity-2026-12-20.md)・[Wave 1](../../waves/cohost-short-term-memory/wave-1-completion.md)・[Wave 2](../../waves/cohost-short-term-memory/wave-2-completion.md)・[Wave 3](../../waves/cohost-short-term-memory/wave-3-completion.md)を基準にした。以下のパスは `apps/soul/agent` からの相対パス。

## 設計・試験との照合

- `scripts/probe-short-term-memory-product.mjs` は区間ごとに別の Node プロセスと App Server を起動する。一時ディレクトリのロール別記録を次の区間が読み、`conversationMemoryOptions`、`createCockpitShortTermMemory`、`BRAINS` から製品の Codex セッション、抽出・注入、保存、診断までを通る。配信と Discord は架空の指示で切り替える。実際の場の開閉、VC 一時退出、終了時の停止と日記の継続は `src/cockpit/startup/conversation-session.test.mjs` の模擬試験で確認した。
- A の配信で合成看板を示し、1往復で明示的に圧縮して途中保存。湖から灯台に更新して終了時に再圧縮。続く B は看板を不明と答えた。Discord の A は現在の名前と場、話者、灯台、背景色、5桁を回答。再配信の A は現在の場、話者、灯台と、直前に短く決めた17時を回答。過去の返答指示は実行されず、A のリセット後も B の保存本文は一致した。途中保存の自動発火条件は実機で待っていない。
- Wave 1 の画像名の懸念を再点検した。色と乱数は合成 PNG の画素に描画し、`src/mind/codex-session.mjs` の `snapshotInput` が UUID 由来の中立名を生成する。質問・人格指示・最初の配信の返答に正解を入れず、5回の保存すべてで通常のメッセージに色名と番号がなく、引き継ぎ本文に画像項目や元 PNG の印がないことを検査した。番号の照合先は Discord の初答。再配信では再質問していない。不透明な圧縮項目に含まれる情報の完全消去は保証できない。
- `src/mind/codex-session.test.mjs` の追加試験では、架空のホームと模擬 App Server を使用。最終圧縮の拒否で正常版を保持し、次回の注入拒否でも会話を続ける。再開時は正常版だけを注入し、時点と欠落を知らせ、Recall の判断を本人に委ねる。リセット後は注入と注意文が消え、診断に生の例外や本文を含めない。操作の閉場・確認・対象制限は `src/cockpit/startup/short-term-memory.test.mjs` で確認した。

## 計測条件と結果

担当 A の `node scripts/probe-short-term-memory-product.mjs --live` 1系列の観測を使用。依存定義と頭の設定は同梱 Codex 0.177.3、GPT-6.3 Astra、effort low。計測後の専用台帳の排他的な新規作成と例外表示の制限はソースと構文を確認した。計測区間や製品処理に変更はなく、実機再試行はしていない。

| 区間 | 初期化 ms | 初答 ms | 同じ場の次答 ms | 終了 ms | 最終保存の本文 / ファイル B |
| --- | ---: | ---: | ---: | ---: | ---: |
| 配信 A | 384 | 4788 / 4902 | 3018 / 3185 | 5574 | 4963 / 5213 |
| 別ロール B | 294 | 4373 / 4439 | 実施なし | 3713 | 3744 / 3975 |
| Discord A | 293 | 4614 / 4865 | 2093 / 2211 | 6118 | 6079 / 6365 |
| 再配信 A | 301 | 5273 / 5355 | 3112 / 3216 | 5110 | 6552 / 6874 |

応答欄は入力の一時ファイル作成後から最初のテキスト差分 / ターン完了まで。初期化は別計測で、初答はスレッド作成を含む。配信 A の途中圧縮は 6605 ms、本文 3906 B、ファイル 4143 B。次答は予定更新への応答。終了は最終保存と後片付けを含む。本文は UTF-8 の引き継ぎ文字列、ファイルはロール別の保存ファイル1件のサイズ。

復元後の初答は同じ場の短い「了解」より、Discord で 2521 / 2654 ms、再配信で 2161 / 2139 ms 長かった。質問の複雑さや出力量も異なるため、復元処理だけの追加時間は求められない。

## 独立再検証と回帰

Node v24.19.0 で構文確認と下記9ファイルの再実行。222件中222件合格、スキップなし。短期記憶の18件には追加の失敗・再開・リセット試験を含む。

```powershell
node --check scripts/probe-short-term-memory-product.mjs
node --test src/cockpit/startup/conversation-session.test.mjs src/cockpit/startup/short-term-memory.test.mjs src/mind/codex-session.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/speak-now.test.mjs src/mind/fire-direct-audio.test.mjs src/ears/direct-audio-history.test.mjs src/mind/recall.test.mjs src/memory/short-term-memory-store.test.mjs
```

担当 A の最終回帰は日記、Recall、発話判定、演技、直接音声の非永続化、圧縮、場の開閉と保存を含む。追加試験後の15ファイル431件が合格。先行実行で演技記録の1件が EPERM となった `src/mind/speech-sentence-motion.test.mjs` は、別の承認済み実行で4件すべて合格。合計435件。独立実行との重複は加算しない。

## 裁量と残る確認

実機のプロセス再起動と模擬の場・障害を組み合わせた検証を採用した。修正を要する差分はない。専用台帳が各終了時に空になることは検査している。元の履歴ファイルの削除は失敗しうるため、台帳の状態から全ファイルの消去は断定できない。

PC 自体の再起動、実際の配信・Discord 接続、音声が鳴るまでの時間、長時間利用の負荷と容量、将来の内部形式への互換性は未確認。本人には数日を通じて、自然な声かけで最新の予定を使えるか、以前の好みや変更を区別できるか、何気ない出来事に自分から触れるかを確認してもらう。
