# W6 C　場ごとの視線設定と身体切替時の発話

[計画](../../orchestration/chappy-stage3d-wave-plan.md)の追加決定に合わせ、[W4](wave-4-c.md)の暫定OFFを変更した。以下は `apps/soul/agent/` 起点。

## 初期値と保存

配信・Discordともに「画面の変化に目を向ける」は未設定時ON。`src/cockpit/cockpit-settings-store.mjs` で `streamScreenGazeEnabled` と `discordScreenGazeEnabled` に保存し、明示したOFFを復元する。短期的直観の思考とは独立しており、視線だけONでも選択窓を100ms間隔で観測する。両方OFFでこの観測を停止する。

`src/cockpit/cockpit-server.mjs` の `GET /api/screen-gaze` と `POST /api/screen-gaze`（例 `{"venue":"discord","enabled":false}`）は `screenGaze={stream,discord}` と `screenGazeRevision` を返し、`/api/state` にも反映する。既存の設定ファイルを読み直して対象のキーだけを変更し、一時ファイルから置換できた後に限り、稼働中の値と版を更新する。入力不正は400、保存先の実装なしは503、保存失敗は500。版はサーバー稼働中に単調増加する。

## 操作画面と検証

配信・Discordの準備画面で「画面の直感」と「画面の変化に目を向ける」を個別に操作できる。幅960px以上かつ高さ481px以上では同じ行に並べ、直感OFFでも視線ONなら選択窓を観測することを示した。狭い画面では項目ごとに説明を表示する。

UI担当が `src/cockpit/` で `node --test cockpit-ui*.test.mjs` の166件と、Playwrightを用いた `settings-{visual-intuition,long-term-intuition,layout,preparation}.browser.mjs` の4本の合格を確認した。視線の試験は模擬HTTP・SSEで両場×4幅を通し、設定の独立、再読込、保存エラー、遅着、ラベル、Tab・Space操作、支援技術向けの説明を確認した。画像例はリポジトリ直下の `tmp/cockpit-visual-intuition/{stream-1280-gaze,discord-960-gaze,discord-360-gaze,stream-320-gaze-failure}.png`。

**残件**　既存の `settings-cross-layout.browser.mjs` は1280×800で縦スクロール量を0とする条件に失敗した。この試験は変更していない。HEADのUIを別途配信して比較した結果を下表に示す。追加計測ではこの条件だけを下端ボタンの表示・有効・フォーカス確認に置き換え、全4幅の操作と他の条件が通った。

| 画面寸法 | 配信の縦スクロール量（変更前→後、px） | Discord（同左） |
| --- | ---: | ---: |
| 1280×800 | 130→130 | 84→84 |
| 960×720 | 210→210 | 164→164 |
| 360×640 | 928→1027 | 835→934 |
| 320×480 | 1138→1237 | 1045→1144 |

## サーバーと発話の検証

- 配信・Discordの両場で思考と視線の4状態、初期ONから思考なしの観測、保存失敗時の観測継続を確認した。場別の同時書込、同じ場での4件の並行変更、再起動2回、他設定の保持、破損ファイルの上書き防止を一時ディレクトリで検証した。
- 選択窓の取得例外が続く間は失敗通知と視線解除が各1回。復帰後は旧注視を再送せず、新しい動きに別世代で反応した。視線だけのとき思考要求は0件。
- [W1](wave-1-c.md)の模擬親に1本のWebSocketで接続し、2D→空→3D→空→2Dを1発話のまま通した。5母音の時刻と開度を順に保ち、開始・終了は各1回。空の2区間で演技判定はなく、候補は各身体に更新された。旧版の視線送信と最初の2Dの遅着した演技受理は失効した。[W2](wave-2-c.md)の固定音声による両場の発話、中断、KILL、話し直しも再試験した。

Node v24.19.0 の `node --test` で次の23ファイルの726件が合格した。以下の末尾はすべて `.test.mjs`。

- `src/visual-intuition/{visual-experience,visual-intuition,habituation,screen-gaze}`、`src/eyes/visual-observation`、`src/channel/{channel-client,neutral-channel,speech-motion-capabilities}`
- `src/cockpit/{visual-thinking,visual-intuition-settings,cockpit-server-discord-i,cockpit-server,cockpit-settings-store}`、`src/cockpit/venue/{neutral-venue,neutral-driver}`
- `src/mind/{fire-visual-intuition,fire-diagnostics,fire-orchestrator,speech-failure-isolation}`、`src/voice/speech-streamer`、`src/discord/discord-stream-player-discord-e`、`scripts/{cockpit-startup,verify-stage3d-speech}`

`scripts/cockpit.test.mjs` は `--test-name-pattern='speech motion|failed catalog|createLazyChannel'` で16件合格。`src/mind/speech-sentence-{motion,playback}.test.mjs` は履歴保存2件でサンドボックス内のハードリンク作成がEPERMとなり、通常権限の一時ディレクトリで再実行して12件合格。Cの試験では実配信、実VC、実窓および実親での身体切替や音声の聞こえ方は確認していない。
