# Wave 3　取得経路と準備画面の独立レビュー

**判定　合格（第2巡）**　Discord の設定読込に失敗したときに、実際には共有中でも「使わない」「音は取得されません」と案内される問題を修正した。遅延・失敗・再試行・解除時の表示と撮影状態を独立確認した。

Review-Sylph が [計画](../../orchestration/soul-wgc-wave-plan.md)、[合意した挙動](../../../architecture/window-capture.md)、[Wave 2 のレビュー](wave-2.md)、[Wave 3 の一次試験](../../waves/soul-wgc/wave-3.md) と専用作業ツリーの実装・試験を照合した。対象は `codex/soul-wgc` の `d536441f` 上の変更。第1巡の SHA-256 先頭16桁を記録する。

| 対象 | SHA-256 先頭 |
| --- | --- |
| [サーバー](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs) | `FF83E3006A87C90A` |
| [場ごとの取得処理](../../../../../apps/soul/agent/src/cockpit/venue/window-capture.mjs) | `F414A6819BC76EA7` |
| [結合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs) | `B32ACF98575B5307` |
| [Discord 準備画面](../../../../../apps/soul/agent/src/cockpit/ui/settings/discord.mjs) | `92A4B8D7CF0FEC6B` |
| [準備画面のブラウザー試験](../../../../../apps/soul/agent/src/cockpit/settings-preparation.browser.mjs) | `0298553D6D6F337D` |
| WGC 実行ファイル | `9A1729B6EF822968` |

## 設計適合と先行指摘の再確認

- [起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs) が発話、画像履歴、配信の OCR に共通の取得処理を渡す。窓の音声を有効にすると音声の対象に合わせる。Discord の切断中に手動で要求した画像は単発で取得し、再接続前に取得した画像を履歴に混ぜない。
- HTTP と SSE で配信・Discord の状態を別々に返す。設定がなければ未設定、閉場中に設定がある場合は待機中。実際の成功時のみ取得中を表示する。サーバーの版番号と [画面側の比較](../../../../../apps/soul/agent/src/cockpit/ui/app.mjs) により、遅い POST が新しい SSE の状態と配信タイトルを巻き戻さない。新旧を逆順に渡す回帰試験を確認した。
- 保存済みの窓が一覧にない場合、別の先頭候補を選ぶ問題を修正した。[選択肢の作成](../../../../../apps/soul/agent/src/cockpit/view-logic/settings.mjs) で「今は見当たらない」として残し、前後の空白数を表示して元の値を保持する。未編集の適用と実際の候補への選び直しを検証した。
- Discord の準備画面は表示時に専用 GET で選択先を確認する。別の操作欄で変更・解除したあとに表示を開き直し、古い GET が後から完了しても新しい値が保たれることを確認した。GET 自体が失敗した場合の差分は第2巡で解消した。

## 独立試験

専用作業ツリーのルートから次を実行した。実機試験用の環境変数とブラウザーのパスはそれぞれ別の PowerShell プロセスに限定した。稼働中の Cockpit、実設定、実際の会話と記憶には接続していない。

```powershell
node --test apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs apps/soul/agent/src/cockpit/cockpit-ui*.test.mjs apps/soul/agent/src/cockpit/settings-select.test.mjs apps/soul/agent/src/cockpit/view-logic/*.test.mjs apps/soul/agent/src/cockpit/cockpit-static-assets.test.mjs apps/soul/agent/scripts/cockpit-discord-b.test.mjs apps/soul/agent/src/cockpit/venue/window-audio.test.mjs apps/soul/agent/src/eyes/window-capture-session.test.mjs

$env:SOUL_WGC_FIXTURE='1'
node --test --test-name-pattern="WGC 実機" apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs

$env:PLAYWRIGHT_BROWSERS_PATH='C:\Users\remie\AppData\Local\ms-playwright'
node apps/soul/agent/src/cockpit/settings-preparation.browser.mjs
node apps/soul/agent/src/cockpit/settings-log.browser.mjs
```

- Node の対象試験は384/384件成功、スキップなし。配信の500 ms 間隔の3枚と発話時のみの1枚、OCR の1,300 ms 周期と停止、取得失敗時に画像なしで続ける会話と明示要求の失敗、6状態、同じ失敗の反復、Discord の窓変更中の遅延応答、音声固定先、切断・移動・退出・再入室を検証した。実装担当の関連試験938件・画面試験349件と独立試験の対象には重複があるため、独立試験の件数には加えていない。
- 通常権限（Medium、S-1-16-8192）の実機試験は1/1件成功。専用合成窓から実際の WGC を通じ、OCR 入力で1280×720、模擬の推論入力で1024×576を確認した。配信時は赤（254、0、0）、最小化中の手動要求は失敗。復帰後と模擬 Discord では緑（0、255、1）が届いた。3回とも推論入力と送信ログの JPEG が一致し、配信停止と VC 退出後の終了コードはともに0、残存ヘルパーは0件。
- 隔離した Chromium で [準備画面](../../../../../apps/soul/agent/src/cockpit/settings-preparation.browser.mjs) と [送信ログ](../../../../../apps/soul/agent/src/cockpit/settings-log.browser.mjs) を1280×800、360×640、320×480で実行し、両方とも終了コード0。6状態の表記と色、長い窓名、配置・フォーカス、繰り返す失敗で通知が増えないこと、前後の空白の保存、ログの画像4枚の復号を確認した。画面には合成データを使った。

## 第1巡で確認した差分

第1巡の実装では Discord の専用 GET が失敗すると `ui/settings/discord.mjs` の例外処理が `setDiscordVision(null)` を呼ぶ。選択欄は「使わない」を表示し、[音声欄](../../../../../apps/soul/agent/src/cockpit/view-logic/window-audio.mjs) は窓が未選択で音を取得しないと案内する。取得状態は独立した SSE から来るため「取得中」と矛盾し得る。これは静的確認で見つけた。確認中・失敗と明示的な解除を区別し、取得中に GET を失敗させる検証を依頼した。

## 第2巡の修正と再検証

第2巡の変更は [Discord の準備画面](../../../../../apps/soul/agent/src/cockpit/ui/settings/discord.mjs)（SHA-256 先頭 `F536FC53D7FEC120`）、[音声欄](../../../../../apps/soul/agent/src/cockpit/ui/window-audio-settings.mjs)（`34F6A2C7B6EEC388`）、[表示判定](../../../../../apps/soul/agent/src/cockpit/view-logic/window-audio.mjs)（`03106221B6DB1902`）、[画面の自動試験](../../../../../apps/soul/agent/src/cockpit/cockpit-ui-discord-g.test.mjs)（`C62E523204367C08`）、[準備画面のブラウザー試験](../../../../../apps/soul/agent/src/cockpit/settings-preparation.browser.mjs)（`390B06D855CEF677`）の5件。取得経路と送信ログには変更がなく、第1巡の実機・結合試験とログ表示の結果を引き継いだ。

```powershell
node --test apps/soul/agent/src/cockpit/cockpit-ui*.test.mjs apps/soul/agent/src/cockpit/settings-select.test.mjs apps/soul/agent/src/cockpit/view-logic/*.test.mjs apps/soul/agent/src/cockpit/cockpit-static-assets.test.mjs
$env:PLAYWRIGHT_BROWSERS_PATH='C:\Users\remie\AppData\Local\ms-playwright'
node apps/soul/agent/src/cockpit/settings-preparation.browser.mjs
```

Node は349/349件成功、スキップなし。隔離した Chromium は1280×800、360×640、320×480で成功した。撮影状態に「取得中」を与えたまま専用 GET の応答を保留し、次に409を返した。選択欄と音声欄は「見る窓を確認中」から「見る窓を取得できません」に変化し、選択欄は無効、撮影状態は「取得中」を維持した。音声を取得しないという誤案内は出なかった。「一覧を更新」で変更後の窓が反映され、別経路で解除して正常に読み直した時点で「使わない」と音声欄の未選択案内が表示された。以前の保留応答をその後で返しても解除状態は保たれた。第1巡の指摘に未修正項目はない。

## 保留範囲

実サービスへの送信、実際の VC・音声機器、OBS への映り込み、長時間の運用負荷は今回の検証範囲外。
