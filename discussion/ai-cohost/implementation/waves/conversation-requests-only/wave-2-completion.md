# Wave 2　旧経路の撤去と横断検証

[合意](../../../architecture/conversation-requests-only.md)・[2 Wave の計画](../../orchestration/conversation-requests-only-wave-plan.md)・[Wave 1 の完了記録](wave-1-completion.md)・[Wave 2 の独立レビュー](../../reviews/conversation-requests-only/wave-2-review.md)

Wave 2 は第1巡で独立レビュー合格。新規の Gnome が実装し、別の Review-Sylph が検証した。両 Wave 合計で `apps/` 以下の変更60、削除16、新規6ファイル。

## 変更範囲と判断

- `apps/soul/agent/skills/expression.md`、`src/mind/expression-*`、`scripts/observe-expressions.mjs` と専用試験を撤去。強度設定、送信、診断、SSE、画面表示、通知の利用元を調べ、旧表情専用部分を外した。`apps/soul/README.md` と `scripts/{preflight-fire,observe-vision,spike-codex-terra}.mjs` も現行の会話に合わせた。
- `src/mind/speech-intent-*` の旧区間指定、再生分岐、区間専用の記録を撤去。文別判定、再生、発話との同期、記録は `speech-sentence-{motion,playback,delivery,recorder}.mjs` に分けた。現在使う診断 `intent.*`、記録先 `tmp/speech-intent-motion/` と形式 `version: 2` はそのまま。過去の記録を書き換えていない。
- `src/test-support/` と Player の `speech-sentence-motion-integration.test.ts` は、文別入力から判定と再生を試す。旧表情に依存していた汎用 `intent.envelope` の重ね合わせは独立した入力で検証する。Player の製品コード、公開 Channel 契約、既存モデル、配布物に変更はない。

## 検証結果

実装担当と独立レビュアーがそれぞれ確認した。Soul 全188ファイル **2,775/2,775件**、Player 関連28ファイル **332/332件** が成功した。Player の型検査、Soul の境界検査1,836ファイルと fixture 5件、差分検査も通過した。

- 配信と Discord の往復、結果待ちの会話、切断・復帰、身体なしを確認。実 WebSocket による結合試験で文別の判定を待たずに音声が進むこと、発話演技52本・63組、ニュートラル19種・36文脈を確認した。
- 独立レビューでは ElevenLabs と Aivis、身体の有無、逐次と一括、依頼の構成を組み合わせた16条件で各2ターンを実行した。依頼と判定の応答を保留しても全32ターンが終わり、合成42回と会話行の本文が期待に一致。身体ありの ElevenLabs だけで12文の判定が行われ、読了後の判定は12件とも記録され、再生は始まらなかった。
- 演技候補44種と見送り、注意先4種、画面共有の有無を組み合わせた360件で判定から記録までを追加確認した。選択した163件は再生し、未対応の197件で送信はなかった。

## 検証の再現方法

- Soul は `apps/soul/agent/` の実装・試験・教示、Channel スキーマ、Silero モデル、Zipformer 語彙表等を隔離コピーし、外部応答を模擬した。仮のホームで `node --test --test-concurrency=5 --test-reporter=spec` に通知ブラウザー試験を除く試験ファイルを指定。一時ファイルへのハードリンクが制限される環境では `EPERM` となるため、許可された一時領域で再実行した。
- 仮の `USERPROFILE` ではブラウザーが起動しなかった。通知試験のみ `USERPROFILE` を上書きせず `COCKPIT_TEST_BROWSER` に Chrome を指定し、隔離コピーから `node --test --test-reporter=spec scripts/cockpit-settings-notifications-browser.test.mjs` を一時プロファイルで実行した。
- Player は `NEUTRAL_MOTION_MODEL_JSON` に既存の r844 の `model.json` を指定。`NEUTRAL_MOTION_ENDURANCE_REPORT=0` で実ファイルへのレポート出力を止め、リポジトリ直下で以下を実行した。

```powershell
pnpm.cmd exec vitest run apps/runtime-player/src/main/control-channel apps/runtime-player/src/main/role-composition/contextual-neutral-endurance.test.ts apps/runtime-player/src/main/role-composition/contextual-neutral-venue.test.ts apps/runtime-player/src/main/role-composition/autonomous-neutral-integration.test.ts
```

## 起動と本人確認

隔離コピーで `start-cockpit.cmd --help` が終了コード0。`apps/soul/agent/` から `node scripts/preflight-fire.mjs` の模擬疎通が成功した。`node scripts/cockpit.mjs --port 0` で `/`、`/api/state`、`/api/events` が HTTP 200 になり、標準入力を閉じると終了コード0だった。

追加ビルドは不要。既存の Player とリポジトリ直下の `start-cockpit.cmd` を使い、新しく開始した会話で普段の返事と仕草、思い出しの依頼後も続く会話を確認する。Discord では資料を頼んだ後の会話も確認できる。実サービスの応答、実配信、実際の声と見た目の体感は未確認。既存のロール、現用の場や記憶、認証、ログには手を加えていない。

Wave 1 で記録した書式外の連鎖比較、複数の合成文にまたがる安全確認、資源取得待ち中の停止と復帰に関する制約は残る。[Wave 1 の検証結果と引き継ぎ](wave-1-completion.md#検証結果と引き継ぎ)を参照。
