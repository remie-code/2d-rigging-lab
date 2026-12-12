# Wave 1C　準備画面と設定

実装と独立レビューが完了。2回目のレビューで合格した。配信と Discord の準備画面で、音声の直接入力をそれぞれ初期 OFF とし、選択を再起動後にも復元する。非対応モデルでは選択を維持し、現在のモデルに音声を送らないことと対応モデルの GPT-6.3 Astra を表示する。Discord の準備には、自分を含む VC 参加者全員からチャッピー自身を除いた声が送信対象となることを記載した。[合意](../../../architecture/direct-audio.md)・[実装計画](../../orchestration/direct-audio-wave-plan.md)・[独立レビュー](../../reviews/direct-audio/wave-1c-review.md)

## Wave 2 への引き継ぎ

- `createFileSettingsStore()` の `getDirectAudioSettings()` が `{ stream: boolean, discord: boolean }` を返す。JSON のキーは `streamDirectAudioEnabled` と `discordDirectAudioEnabled`。各キーは `true` のときだけ有効。`setDirectAudioEnabled(experience, enabled)` は場の種類 `"stream"` / `"discord"` と真偽値を受け、指定の値だけ保存する。初回は設定ファイルを作り、既存ファイルには同じディレクトリの一時ファイルから置換を行う。入力が無効な場合と読取・解析・書込・置換失敗では例外となり、保存成功後に `true` を返す。
- `POST /api/direct-audio` は `{ experience, enabled }` を受ける。保存成功後に音声の有効状態を反映し、`streamPrepRevision` を進め、更新済み snapshot を返して SSE に配信する。通常の初期・GET・SSE snapshot と、準備設定を保存するすべての成功応答で、`streamPrep` に `directAudio: { stream, discord }`、トップレベルに `directAudioSupported` と `streamPrepRevision` を同じ版で含める。
- `directAudioSupported` は Wave 1B の判定を現在の実効モデルに適用した boolean を渡す。欠落・非 boolean は UI で対応未確認となる。実効モデルの対応可否が変わった場合も `streamPrepRevision` を進めて発行する。UI は古い版の更新を拒むため、同じ版で異なる選択値や対応可否を発行しない。
- `cockpit-direct-audio-settings.mjs` の `resolveDirectAudioMaxSeconds(process.env.CHAPPY_DIRECT_AUDIO_MAX_SECONDS)` は既定180秒、許容値は1〜2,147,483の整数秒。未設定・無効値は既定に戻る。保持側の `maxDurationMs` には `* 1000` で渡す。上限は環境変数で調整する。

## 変更と検証

- `apps/soul/agent/src/cockpit/` 配下の `cockpit-settings-store.mjs`、`cockpit-direct-audio-settings.mjs`、`ui/app.mjs`、`ui/settings-drawer.mjs`、`view-logic/settings.mjs` と、`cockpit-direct-audio-settings.test.mjs`、`cockpit-ui-settings.test.mjs`、`cockpit-ui.test.mjs` を変更した。
- Gnome と Review-Sylph が Cockpit の全50ファイル・765件をそれぞれ実行し、失敗は0件。旧設定との互換、トグルの独立性と復元、モデル切替と古い snapshot、上限の既定と無効値を確認した。最終レビューでは隔離した読取 EIO、部分書込み、置換 EIO でエラーが伝播し、元設定が保持され、一時ファイルが残らないことも独立に確認した。
- 実際の HTTP・起動・発話推論への配線、ブラウザでの準備画面の操作、音声送受信は Wave 2 で確認する。通常の設定、既存の場、実際の参加者の音声は検証に使っていない。
