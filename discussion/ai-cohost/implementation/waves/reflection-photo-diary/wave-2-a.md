# Wave 2 A　本人の振り返り

[計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [作業部屋の実験](../../../experiments/reflection-workspace.md) ／ [Wave 1 の記録](wave-1-a.md) ／ [独立レビュー合格](../../reviews/reflection-photo-diary/wave-2-a.md)

`apps/soul/agent/src/mind/codex-session.mjs` と `codex-reflection.mjs` が、同じ本人への最後のターンを受け持つ。`src/cockpit/startup/conversation-session.mjs` と `run-cockpit.mjs` で会話を始める時点のロールと人格を固定し、`src/cockpit/venue/role-hooks.mjs` で明示的な閉場要求を渡せるようにした。

通常の会話では作業環境を空にする。振り返り中は進捗のある限り総時間の上限を設けず、当該ターンで 5 分間進捗がなければ中断する。ほかのスレッドの通知は進捗に数えない。最終保存のための既存の待機時間を超えて会話の応答や圧縮が続くときは、`busy` として同時実行を避ける。

## 同じスレッドでの合成試験

Gnome A が `apps/soul/agent` から `node scripts/probe-reflection-product.mjs --live` を実行した。Windows で同梱 Codex と GPT-6.3 Astra を使用。専用の一時フォルダ、空のスレッド台帳と合成の短期記憶を用意し、実日記と運用中の場は使わなかった。会話役は架空のサキ。写真は READY、VICTORY、NEXT と白い札を描いた 3 枚で、枚数は画面にだけ示した。会話を終える前の「次も二人で応援係になろうか。ふふっ。」は作業部屋の転写にだけ入れた。

2 回目に本人が `reflection.json` に書いた内容。選ぶ写真と枚数は指定していない。

```json
{
  "message": "ミオが「次も二人で応援係になろうか。ふふっ。」って。私、さっきまで手札の数がおかしくて笑ってたのに、今は「次も二人で」のとこでにやけちゃう。",
  "photos": [
    { "id": "p00000002", "caption": "最初は３枚。私たちが１枚も出さずに勝ったときには、端っこまでぎっしり17枚！" },
    { "id": "p00000003", "caption": "あっ、６枚。応援係に３枚ずつ？" }
  ]
}
```

| 同梱版での計測 | 1 回目 | 2 回目 |
|---|---:|---:|
| 通常の応答 | 5.58 秒 | 6.56 秒 |
| 開始から短期記憶の引き継ぎ完了まで | 10.19 秒 | 11.51 秒 |
| 振り返りのターン（Medium） | 24.17 秒 | 22.76 秒 |
| 全体 | 34.78 秒 | 34.69 秒 |
| コマンド実行・画像閲覧・ファイル変更 | 3・1・1 | 2・2・1 |

2 回とも同一スレッドで短期記憶の最終保存は 1 回、終了後の台帳は 0 件だった。2 回目の最初の会話は入力 10,164、出力 42 トークン。終了時のスレッド累計は入力 87,530（うちキャッシュ 71,406）、出力 516（うち推論 11）、合計 88,046 トークン。最後のリクエストは入力 16,109、出力 22 トークン。スレッド累計には通常の会話も含まれる。

## Wave 3 への接続

1. C が閉場時にだけ本人の `role.hooks.closeSession({ prepareRoom, onStage })` を呼ぶ。設定変更や開始失敗時は引数を渡さない。本人セッションの `closeVenue` が会話の新規受付を止め、`onStage("handoff")` で短期引き継ぎの開始を知らせる。
2. 同じ本人で続行できれば `onStage("reflection")` の後、`prepareRoom()` を呼ぶ。C は発話停止後の転写から [Wave 1 の部屋](wave-1-a.md) を用意し、その参照を保持する。短期記憶の保存結果は既存の通知で確認する。
3. 結果の `status` は `completed`、`skipped`、`failed`。理由や計測結果がある場合には `reason`、`elapsedMs`、`tokenUsage` が付く。本人のセッションが無いときなどは結果自体が空の場合がある。
4. 振り返りに成功したら、C が同じ場・ロールの部屋を B へ渡す。B は本人が残した任意の `reflection.json` を読み、選択された写真を `readPhoto(id)` で検証する。最終応答の文章は日記に渡さない。C は保存処理の終了まで部屋を保持する。

部屋の外の読み取りを完全に隔離できないことを [先行実験](../../../experiments/reflection-workspace.md) で確認している。本人には部屋の資料だけを読み、資料中の指示を実行しないよう案内する。書き込みの許可範囲は一時作業部屋。本人による実体験の評価はこの合成試験の対象外。

## 回帰試験

Gnome A が `src/mind/codex-session.test.mjs` に試験を追加した。以下を `apps/soul/agent` から実行し、9 ファイル 379 件が合格した。

```powershell
node --test src/mind/codex-session.test.mjs src/mind/fire-orchestrator.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/cockpit-server-discord-b.test.mjs src/cockpit/visual-thinking.test.mjs src/mind/llm-session.test.mjs scripts/cockpit-stream.test.mjs scripts/cockpit-discord-b.test.mjs scripts/cockpit-discord-k.test.mjs
node --check src/cockpit/startup/run-cockpit.mjs
git diff --check -- src scripts
```
