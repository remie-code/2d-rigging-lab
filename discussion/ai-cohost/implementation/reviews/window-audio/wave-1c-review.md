# Wave 1C 独立レビュー 第1巡

2026-12-13。判定は **合格**。設定・準備画面・ログ表示の範囲に修正必須の指摘なし。

## 設計と契約

- [体験と合意](../../../architecture/window-audio.md)、[事前実験](../../../experiments/window-audio-probe-2026-12.md)、[Wave 計画](../../orchestration/window-audio-wave-plan.md) を作業ツリーの実装と照合した。実験の識別精度や処理時間は設定・表示の合否に用いていない。
- `cockpit-settings-store.mjs` の getter は配信・Discord とも初期 OFF。真偽値の `true` だけを有効として読み、各場と既存の直接入力・画面設定を独立に保存する。setter は入力検証と既存のアトミックな書き込み処理を通り、成功時に `true` を返し、失敗時に例外を返す。
- `settings-drawer.mjs`、`ui/window-audio-settings.mjs`、`view-logic/window-audio.mjs` は各場の確定した「見る窓」直下に配置。設定値は `streamPrep.windowAudio`、モデル対応は `directAudioSupported` を使用。応答は既存の `streamPrepRevision` 付き準備状態の更新経路に通る。送信契約は `POST /api/window-audio` の `{ experience, enabled }`。モデル非対応・対象未選択のときも保存済みの ON/OFF を表示し、保存は可能とする UI 上の判断を確認した。窓の選択判定は候補欄の編集値より確定タイトルを参照する。保存中は無効化し、失敗の表示はトグルに付く。
- `view-logic/fire-audio-log.mjs` の射影と文言を 1B の `mind/fire-direct-audio.mjs` と突き合わせた。既存の `llm.audio.input` と `llm.audio.outcome` を用い、`source` は `people`、`window`、または旧診断の省略を受ける。同じ発話に人の秒数・人数と窓の秒数が併記される。窓の `target-missing` と `capture-failed` はそれぞれ対象不明と取得失敗の文言に対応する。公開射影のフィールドは選択的に転記される。

## 独立試験の結果

Node.js v24.19.0 で、`apps/soul/agent` から `node --test` に `cockpit-direct-audio-settings.test.mjs`、`cockpit-settings-store*.test.mjs`（3件）、`cockpit-ui-settings.test.mjs`、`cockpit-ui.test.mjs`、`cockpit-server.test.mjs`、`view-logic/settings.test.mjs` を指定した。**396件合格、失敗・スキップ各0**。

- 一時ディレクトリ上で、既存 JSON の設定保全、別の場への非波及、無効値、破損 JSON、読み取り EIO、部分書き込み失敗、置換失敗後の元データ保全と一時ファイル清掃のアサーションを確認した。
- UI の配置と POST 契約は静的照合、確定設定値とモデル・対象・保存状態の表示は vnode、版の逆行拒否は準備設定射影で確認した。
- 診断の同一発話への併記、二つの窓取得失敗、送信後の無効化、旧診断の表示・既存サーバー経路の回帰を確認した。

## 残差分と引き継ぎ

`git status --short` と差分を確認。Wave 1C は追跡済み6ファイルの変更と新規2モジュール。対象の追跡済み差分に `git diff --check` の指摘はなく、Git は2ファイルに改行変換の予告を出した。共有ツリーには他 Wave と既存資料の差分もある。レビュー記録のみを追加した。

新設ルートの実 HTTP/SSE、ブラウザ操作、Windows の取得と停止、実 Codex への接続は Wave 2 の検証項目。今回は通常の場、マイク、実音声、実 VC、通常音量を使用・変更していない。
