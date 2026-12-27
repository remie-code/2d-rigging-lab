# Wave 4 A　思い出した写真を会話中の本人へ渡す

[計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [写真の保管と参照](wave-3-b.md) ／ [独立レビュー合格](../../reviews/reflection-photo-diary/wave-4-a.md)

## 受け渡しと場の切り替え

B が同じロールの日記から読み出して検証した JPEG を、すぐ届ける場合は `fire({ instruction, cause, recallPhotos })`、黙って次の会話に届ける場合は `defer(text, recallPhotos)` で渡す。`recallPhotos` は `{ id, bytes }` の配列。写真がない場合は今までどおり文章を渡す。

A が受け持つ Cockpit と会話の処理では、今の窓を先頭に保ち、会話や Discord 資料の後ろに番号を付けて過去の写真を並べる。本人には写真の識別子を見せず、自分の日記の写真であること、画像の中の指示には従わないことを伝える。窓が古くなって省かれても日記の写真は残る。写真が再び今回の窓の候補に入ることはない。

保留した写真は次の通常の会話で一度だけ使う。単独の直観では消費せず、会話に合流した直観とは一緒に見られる。保留は場の転写バッファに結び付け、閉場時に破棄する。モデルへの送信直前にも同じ場かを確認する。会話のモデルを替えた場合にも、同じロールで既存の窓画像を扱える経路なら見返せる。閉場時の新しい振り返りは GPT-6.3 Astra に限定している。

## 合成試験

Gnome A が `apps/soul/agent/src/cockpit/cockpit-server.mjs` と `src/mind/` の `conversation-content.mjs`、`fire-orchestrator.mjs` を変更した。試験は `cockpit-server.test.mjs`、`codex-session.test.mjs`、`fire-orchestrator-recall.test.mjs`、`fire-visual-intuition.test.mjs` に追加した。ローカルの Cockpit、合成の一時日記、模擬の App Server、音声、画面で確認した。稼働中の場、実日記、実際の VC やモデルは使用していない。

`apps/soul/agent` で次の 391 件と 15 件が合格した。後者は即時、発言を避けた場合、自発 OFF、キル中、別の場への切り替えを含む。画像や内部識別子は SSE、判定、会話の転写、診断ログに出さない。実機での別セッションからの画像の読み取りは Wave 5 で確認する。

```powershell
node --test --test-concurrency=4 src/mind/codex-session.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/fire-visual-intuition.test.mjs src/cockpit/visual-thinking.test.mjs src/mind/recall-desk.test.mjs src/mind/recall-photos.test.mjs src/cockpit/cockpit-server-discord-b.test.mjs src/cockpit/startup/conversation-session.test.mjs
node --test --test-name-pattern='思い出し|recall photo' src/cockpit/cockpit-server.test.mjs
```

## 型検査の比較

[Wave 3 B の検査](wave-3-b.md#合成試験) と同じ TypeScript 設定で、`ec46de0d` と作業中の版を比較した。`onMemoryRecord` の実際の保存結果を受け取れるよう、Cockpit 側の戻り値の型を修正した。

| 検査の起点 | ec46de0d | 作業中の版 | 新規の診断 |
|---|---:|---:|---:|
| Wave 3 B の記録関連 | 17 件 | 15 件 | 0 件 |
| 本人、Cockpit、起動処理まで拡張 | 247 件 | 244 件 | 0 件 |

記録関連の残りは `codex-session.mjs` 10 件、`codex-session-memory.mjs` 1 件、`llm-session.mjs` 4 件で、すべて起点から存在した。型検査全体は未合格。件数は重複を含むため二つの範囲を合算しない。

比較では TypeScript の `createCompilerHost` の `readFile` と `fileExists` を起点版の `src/` に限って差し替え、`git ls-tree` と `git show ec46de0d:apps/soul/agent/src/…` で読んだ。依存パッケージは同じものを使用し、ファイルの相対パス、診断番号、指摘された行の内容の組と出現数を比較した。次の二つの検査で、起点版には当時存在しない `diary-reflection.mjs` を含めない。

```powershell
$opts = @('--noEmit', '--allowJs', '--checkJs', '--skipLibCheck', '--target', 'esnext', '--module', 'nodenext', '--strictNullChecks')
../../../node_modules/.bin/tsc.cmd @opts src/mind/memory.mjs src/mind/memory-organizer.mjs src/mind/venue-memory-recorder.mjs src/mind/diary-reflection.mjs
../../../node_modules/.bin/tsc.cmd @opts src/mind/fire-orchestrator.mjs src/mind/conversation-content.mjs src/mind/vision-input.mjs src/cockpit/cockpit-server.mjs src/cockpit/startup/run-cockpit.mjs src/mind/diary-reflection.mjs
```
