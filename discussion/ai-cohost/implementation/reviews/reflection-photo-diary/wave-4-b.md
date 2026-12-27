# Wave 4 B　思い出した写真の取り次ぎの独立レビュー

[計画と合格条件](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [本人との合意](../../../memory/reflection-and-photo-diary.md) ／ [思い出す流れ](../../../memory/recall-flow.md) ／ [写真の保存方式](../../waves/reflection-photo-diary/wave-3-b.md)

**2巡目で合格。** Review-Sylph B が一時フォルダの合成資料で確認した。実日記と運用中の場には触れていない。

## 設計への適合

- `run-cockpit.mjs` の受付時に選んだ置き場の `dir`、`roleId` を対にして渡す。日記を探す役は読み取り専用で、別ロール・欠損・内容の差し替えは `readDiaryPhoto` が拒否する。
- 肯定の応答に含まれる専用行から、要約を切る前に ID を出現順で取り出し、重複を除く。一部が欠けていても、有効な画像と要約が残る。写真だけでも本人へ渡り、旧日記では追加引数が生じない。
- 即時の `fire` と保留の `defer` にだけ画像の配列を渡す。判定中の閉場、机の交換後の遅着、忙しい場合の再試行、自発 OFF・キル中・話題を避けたときの保留を確認した。本人の推論入力になるまでの後半は A が確認する。

## 初回試験と差し戻し

`apps/soul/agent` で次を独立に実行し、150件すべてが合格した。対象ファイルの `git diff --check` も成功した。

```powershell
node --test src/mind/recall-photos.test.mjs src/mind/recall.test.mjs src/mind/recall-desk.test.mjs src/mind/stream-wording-pin.test.mjs src/mind/wording-discord-c.test.mjs src/mind/wording-discord-f.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/cockpit/cockpit-ui-recall.test.mjs
```

追加で模擬セッションの `runRecall` を `createRecallDesk` に接続し、以下を再現した。行番号は初回レビュー時のもの。

1. `recall.mjs:163` で除く専用行は `[photo:` から始まるものに限られる。肯定と要約に続く行に `写真: [data:image/jpeg;base64,/9j/AA==]` を返すと、画像データ文字列が書き手に渡す `onResult`、判定入力、本人への指示に残った。外部 URL を示す同型の行も残る。無効な写真指定は要約からも除き、正規の ID だけを画像解決の対象にする必要がある。
2. `recall-desk.mjs` の `judge` 呼び出しで、直近の会話にあった `photo:` と小文字16進数字64桁の ID が入力に残った。頼みごとと要約に加え、会話を含めた判定入力全体でも写真 ID の除去が必要だった。

## 2巡目

前回と同じ模擬セッションで再確認した。画像データ URI、外部 URL、日記内の画像パスを角括弧に入れた不正な写真指定は、書き手の記録材料・判定入力・本人への指示から除かれた。直近の会話の写真 ID は判定入力に残らず、通常の文章は維持された。画像データ URI、写真 ID、日記の画像パスを含む警告と例外をそれぞれ発生させ、診断がすべて固定文になることも確認した。

通常の閉場では受け付けた依頼の回答を、写真指定を省いた全文でその場の最終書き手へ渡す。本人への配送は止まり、別の場に移るときには遅れて来た回答も捨てる。これらを含む上記8ファイルの再実行は155件全件合格、スキップなし。対象差分の `git diff --check` も成功した。B の範囲に未解消の指摘はない。
