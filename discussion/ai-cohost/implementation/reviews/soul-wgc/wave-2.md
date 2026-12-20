# Wave 2　選択窓の共通セッション独立レビュー

**判定　合格（独立実機レビュー第2巡）**　第1巡では合成窓の変更直後の色が一致せず、修正を依頼した。第2巡は同じ負荷計測直後の色変更32回すべてで画素と撮影時刻を確認した。静止窓では変更を待つ分だけ応答時間が延びた。

Review-Sylph が [Wave 2 の計画](../../orchestration/soul-wgc-wave-plan.md)、[合意した挙動](../../../architecture/window-capture.md)、[画像履歴の条件](../../../architecture/vision-history.md)、[一次試験記録](../../waves/soul-wgc/wave-2.md) とコード・試験を照合した。起点は `codex/soul-wgc` の `d536441f`。第1巡の SHA-256 先頭16桁は次のとおり。

| 対象 | SHA-256 先頭 |
| --- | --- |
| [C++](../../../../../apps/soul/agent/native/wgc/wgc.cpp) | `9A824EA3721ADFE8` |
| 実行ファイル | `C50987519C0BBF9B` |
| [Node 通信](../../../../../apps/soul/agent/src/eyes/wgc-capture.mjs) | `DE6098AA022A1D84` |
| [共通セッション](../../../../../apps/soul/agent/src/eyes/window-capture-session.mjs) | `4D13931027C35AE8` |
| [共有試験](../../../../../apps/soul/agent/scripts/wgc/check-shared.mjs) | `47CC26F5CCF63DD3` |

## 設計適合と先行指摘の再確認

- [タイトル処理](../../../../../apps/soul/agent/src/eyes/window-title.mjs) を配信 POST、[設定ストア](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs)、[Discord の検証・復元](../../../../../apps/soul/agent/src/discord/discord-experience.mjs) で共用する。空白だけなら解除し、それ以外は前後の空白を残す。別々のキーへの保存、再読込、Discord 開始時の明示指定を検証した。無関係な音声デバイスの注記変更は除かれた。
- 場・窓・音声の固定先の変更で旧要求を無効にする。[音声側の照合](../../../../../apps/soul/agent/src/cockpit/venue/window-audio.mjs) と画像側の世代判定を併用する。遅れた旧要求が音声の固定先を戻す不具合と、発話で復旧した直後に履歴・OCR だけが古いエラーを返す不具合は修正済み。固定先変更後と解除後、同じ時計値での再取得を試験した。
- 6状態を確認した。未設定、選択後の待機、実際の取得成功、最小化、対象なし・曖昧、取得失敗を区別する。待機中のネイティブ例外は異常終了で通知する。同じ通信データ内に最小化の応答とその後の復帰・リサイズが入ったとき、後の状態を巻き戻さず次の取得が成功する回帰試験も通った。
- [共通セッション試験](../../../../../apps/soul/agent/src/eyes/window-capture-session.test.mjs) で、解決・取得の遅延、同名での再開、履歴・発話・OCR の要求のまとめ方、取得中の新しい発話、OCR だけの中止、1枚設定での定期取得停止を検証した。静止中は実撮影時刻をそのまま OCR に渡し、同じ時刻の画像を履歴に重ねない。要求時刻は別に保持する。
- 最新フレームの実時刻とキューから取り出した時刻の両方で10秒の上限を判定し、出力直前にも実時刻を再確認する。再検証を1要求につき1回に限り、失敗すれば時間切れになる。無通知の障害と静止を直ちに区別できない点は残る。

## 第1巡の独立試験

専用作業ツリーのルートで次を実行した。Windows の実機試験は通常権限（Medium、S-1-16-8192）で、専用の合成窓だけを使って直列に実施した。

```powershell
node --test apps/soul/agent/src/cockpit/cockpit-server.test.mjs apps/soul/agent/src/cockpit/cockpit-server-discord-g.test.mjs apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs apps/soul/agent/src/cockpit/cockpit-settings-store-discord-g.test.mjs apps/soul/agent/src/discord/discord-experience-discord-g.test.mjs apps/soul/agent/src/eyes/*.test.mjs apps/soul/agent/src/cockpit/venue/window-audio.test.mjs apps/soul/agent/src/window-audio/window-audio-capture.test.mjs apps/soul/agent/src/cockpit/cockpit-settings-store.test.mjs
node apps/soul/agent/scripts/wgc/check.mjs
node apps/soul/agent/scripts/wgc/check-static.mjs
node apps/soul/agent/scripts/wgc/check-shared.mjs
```

- 自動試験は442/442件成功、スキップなし。[単独の実機試験](../../../../../apps/soul/agent/scripts/wgc/check.mjs) は成功。初回441 ms、静止後32 / 33 ms、同名の別窓の背面での変更32 ms、リサイズ33 ms、最小化中に色を変えて復帰した画像282 ms、再生成した窓425 ms。停止、異常終了、時間切れ、出力切断も通った。
- [静止窓試験](../../../../../apps/soul/agent/scripts/wgc/check-static.mjs) は成功。同一 PID に91回要求し、再生成2回、実撮影時刻3種類、受信時の最大経過9,807 ms。1・11・31・61・91回目の DXGI ローカルは11.375 MiB、ハンドル数433で一定。非ローカルは4.363 → 4.379 MiB、Windows の専用カウンターは17 → 24.5 MiB、ワーキングセットは50.74 → 51.07 MiB。終了後に当該 PID の消失を確認した。
- 共有試験では1280×720の合成窓に対して長辺1024・1474を各10組要求した。後者は拡大せず長辺1280。直列の20要求は1組66〜70 ms、同時の10要求は1組41〜47 ms。両サイズで対象・寸法・画素を確認した。
- 続く色変更直後の検査で、当該版の `check-shared.mjs` 90行目から呼ばれた36行目の中央色の照合が失敗した。試験はここで停止し、残存ヘルパーは0件。この版のエラー出力に変更回数と実際の RGB は含まれておらず、原因は断定できない。先行する負荷計測を省き、150 ms 待って赤と緑を交互に切り替えた直後に取得する追加試験では40/40回成功した。このため第2巡は元の負荷計測を含めて再検証した。

## 第2巡の修正と再検証

SHA-256 先頭16桁は C++ が `6CA39E7F2FC31845`、実行ファイルが `9A1729B6EF822968`、共有試験が `40A4509DB2476895`。この3点と [手順書](../../../../../apps/soul/agent/native/wgc/README.md) を照合した。Node 通信と共通セッションは第1巡と同じハッシュで、自動試験の対象に変更はなく、442件の結果を引き継いだ。

要求前の静止時間を待機に充当せず、要求と最後のフレーム到着の両方から100 ms 以上更新がない場合に限り、保持したフレームを元の時刻で使う。JPEG 化の間に新しいフレームが届いた場合は作成済みの JPEG を破棄する。要求後に新しい絵を受け取った場合は100 ms を待たずに応答できる。

第1巡と同じ環境・権限で `check.mjs`、`check-static.mjs`、`check-shared.mjs` の順に再実行し、3本とも成功した。

- 単独試験は初回453 ms、静止後109 / 113 ms、背面111 ms、サイズ変更113 ms、復帰329 ms、再生成329 ms。静止時の応答は第1巡の約32 ms から約110 ms に延びた。
- 静止窓の91要求では再生成3回、実撮影時刻4種類、受信時の最大経過9,999 ms。5測定点で DXGI ローカルは11.375 MiB、非ローカルは4.363 → 4.379 MiB。Windows の専用カウンターは17 → 28.25 MiB、ワーキングセットは50.71 → 50.93 MiB、ハンドル数は433 → 432。終了後に同じ PID が残らないことを確認した。
- 同じ合成窓で2サイズを直列10組、同時10組の順に要求した。両サイズの応答までの中央値は直列222 ms（221〜227 ms）、同時118.5 ms（25〜125 ms）。直後に赤と緑を交互に切り替え、描画変更から取得要求まで待機を入れずに32/32回で期待色と撮影時刻の前進を確認した。画像応答は18〜39 ms。
- 最小化時と対象消失時に旧画像が無効になり、復帰後・同名窓再生成後の画像が変更後の絵と一致した。異常終了後の再取得と閉場後の再開も成功。全試験後のヘルパー残存は0件。第1巡の指摘に未修正項目はない。

## 保留範囲

実際の Cockpit・Discord・音声・OCR 各経路への接続と準備画面の表示は Wave 3 の対象。Discord の切断中に手動発話する場合は一時解決した対象を接続中の音声固定先と分離して確認する。長時間の GPU 資源推移、撮影枠、OBS への影響は今回の試験から判断できない。
