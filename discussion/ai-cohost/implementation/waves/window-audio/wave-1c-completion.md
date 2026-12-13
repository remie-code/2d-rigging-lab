# Wave 1C　設定と表示

設定ストア、準備画面、発話ログの実装と試験が完了し、第1巡の独立レビューで合格した。配信と Discord では「見る窓」の直下に「見ている窓の音を聞く」があり、それぞれ初期 OFF で保存できる。モデルが非対応、対応未確認、窓が未選択の場合も状態が分かる。窓が未選択の場合や非対応モデルを選んでいる場合も、設定は保存できる。発話ログでは人の秒数と人数、窓の秒数、音源ごとの未送信理由を確認できる。[体験と合意](../../../architecture/window-audio.md)・[実装計画](../../orchestration/window-audio-wave-plan.md)・[独立レビュー](../../reviews/window-audio/wave-1c-review.md)

## Wave 2 への引き継ぎ

- `getWindowAudioSettings()` は `{ stream, discord }` を返す。各値は設定 JSON の `streamWindowAudioEnabled`、`discordWindowAudioEnabled` が真偽値の `true` の場合にだけ有効。`setWindowAudioEnabled(experience, enabled)` は場の種類 `"stream"` または `"discord"` と真偽値を受ける。保存を完了すると `true` を返し、入力が無効、読み取り、解析、書き込み、置換のいずれかが失敗すると例外を返す。
- `POST /api/window-audio` は `{ experience, enabled }` を受け、保存成功後の応答と SSE に同じ版の準備状態を載せる。初期・GET・SSE snapshot と準備設定 POST の成功応答は、既存項目を含む `streamPrep` 全体（`streamPrep.windowAudio` は `{ stream, discord }`）、トップレベルの `directAudioSupported` と `streamPrepRevision` を含める。設定値や実効モデルの対応可否が変わるたびに版を進める。UI は保存成功応答と SSE を既存の版比較で反映する。
- `fireAudioDiagnostic()` は `llm.audio.input` / `llm.audio.outcome` の `source` を `"people"` / `"window"` として射影する。従来の `source` 省略も受ける。同じ `fireId` の診断は同じ行に追記される。入力 `sent` には両音源の `seconds` と `retentionLimited`、人の場合だけ `speakerCount` を使う。窓取得で対象を確認できない場合は `target-missing`、取得に失敗した場合は `capture-failed` を渡す。Wave 1B は理由を入力診断に引き渡す。

## 変更と検証

- 設定は `apps/soul/agent/src/cockpit/cockpit-settings-store.mjs`。表示は同ディレクトリの `ui/settings-drawer.mjs`、`ui/window-audio-settings.mjs`、`view-logic/window-audio.mjs`、`view-logic/fire-audio-log.mjs`。関連試験は `cockpit-direct-audio-settings.test.mjs`、`cockpit-ui-settings.test.mjs`、`cockpit-ui.test.mjs`。
- 実装担当と独立レビュー担当が、Cockpit の設定、UI、サーバー対象の8テストファイルでそれぞれ396件成功、失敗0件。隔離設定で旧データ復元、場の分離、破損 JSON、読取失敗、部分書き込み失敗、置換失敗時の元データの保全と一時ファイル清掃を確認した。準備画面の表示、同一発話での人と窓の診断の併記、旧診断の互換性を確認した。
- 実 HTTP・SSE の接続、ブラウザでの実操作、Windows 収音と Codex 入力は Wave 2 の検証範囲。通常の設定や場、マイク、実ユーザー音声、実 VC は検証に使っていない。通常音量と既定デバイスの変更は発生していない。
