# Wave 1 A　本人に届いた画面と会話の一時保管

[進行計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [作業部屋の実験](../../../experiments/reflection-workspace.md) ／ [画像の経路](../../../research/intuition-2026-12/diary-images.md)

**[独立レビュー](../../reviews/reflection-photo-diary/wave-1-a.md) 2 巡で合格。** Gnome A が実装と試験を担当し、Review-Sylph A が初回に閉場時の発話末尾の欠落を再現した。発話停止後の転写を部屋に渡す修正を加え、配信とリモート Discord で確認した。既存の最終日記へ渡す写しは従来どおり。運用中の場と実日記を使わず、一時ディレクトリに作った合成資料で検証した。

## 記録する画面

対象は同梱版で振り返りの実験をした GPT-6.3 Astra。配信と Discord の会話を受け持つロールに、場ごとの UUID を付けた一時保管先を割り当てる。Codex が `turn/start` の応答で有効なターン ID を返したとき、実際に送った窓の JPEG だけを登録する。発話やターンの正常完了は条件に含めない。

`apps/soul/agent/src/mind/` の `fire-orchestrator.mjs`、`vision-input.mjs`、`codex-session.mjs` が受理までを担当し、`reflection-workspace.mjs` が一時保管を担う。`src/cockpit/` の `cockpit-server.mjs`、`venue/lifecycle.mjs`、`venue/remote-close.mjs` が場の開始、転写の引き渡し、掃除を受け持つ。

## B と合わせた受け渡し

場とロールごとに部屋を分ける。A が会話と写真の一覧を用意し、候補 ID、受理時刻、順序、画像形式、バイト数、SHA-256 をプロセス内で保持する。B は本人の任意の出力 `reflection.json` を読み、選ばれた ID を A の `readPhoto(id)` に渡す。A は保存時の記録と読み出したバイト列が一致することを確かめる。本人の出力から画像パスは受け取らない。

本人に作業部屋と出力方法を案内するのは Wave 2、選択を日記に反映するのは Wave 3 で扱う。

`prepare(transcript)` が返す部屋には `roleId`、`venueId`、絶対パス `root`、読み取り専用の `photos`、`readPhoto(id)` がある。部屋の `conversation.jsonl` と `photos.jsonl` は UTF-8 で、同じ時刻軸を使う。写真ごとに `acceptedAtMs`、分かるときは `capturedAtMs` を記録する。`photos/p00000001.jpg` のように通番を割り当て、登録途中に保存が失敗した番号は欠番になる。

## 検証の再現

`apps/soul/agent` で実行。初回は 308 件と一時保管 6 件が合格。隔離環境でリンク作成を拒否された 2 件も、一時フォルダだけを使い通常権限で確認した。Windows PowerShell で出力を UTF-8 にし、`Get-Content -LiteralPath conversation.jsonl -Encoding UTF8 | ConvertFrom-Json` で「手札が十七枚も残ったね！」を読み、写真一覧の ID も取得した。

```powershell
node --test src/mind/codex-session.test.mjs src/mind/fire-orchestrator.test.mjs src/cockpit/startup/conversation-session.test.mjs src/cockpit/cockpit-server-discord-b.test.mjs src/cockpit/visual-thinking.test.mjs src/mind/llm-session.test.mjs
node --test src/mind/reflection-workspace.test.mjs
git diff --check -- src
```

合成時計を 10 秒ずつ進めて 4 時間相当の 1,440 枚を投入した。1 枚 64 KiB のバッファを使い、受付時間の 99 パーセンタイルは 0.0175 ms、最大 0.5055 ms。生成と受付に 83.0 ms、保存と索引に 1,005.3 ms、検査と削除に 150.4 ms を要した。実配信中の負荷、実画像での見え方、本人の利用は後続の検証事項。

## Wave 5 の残課題

通常終了と処理失敗時には場が所有する部屋を片付ける。プロセス強制終了で OS の一時領域に残った部屋を次回起動時に回収する機能は未実装。Wave 5 で残留の確認と取り扱いを検討する。所有者を確かめられない部屋や、ほかの稼働中の場の部屋は削除しない。
