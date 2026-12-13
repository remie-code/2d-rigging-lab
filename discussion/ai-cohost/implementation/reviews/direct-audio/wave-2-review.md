# Wave 2　独立レビュー

2026-12-12。[合意](../../../architecture/direct-audio.md)・[事前確認](../../../experiments/direct-audio-probe-2026-12.md)・[実装計画](../../orchestration/direct-audio-wave-plan.md)・[Wave 1A](../../waves/direct-audio/wave-1a-completion.md)・[Wave 1B](../../waves/direct-audio/wave-1b-completion.md)・[Wave 1C](../../waves/direct-audio/wave-1c-completion.md)

**第4巡合格。** 隔離 Discord 試験で20ms の連続受音が473クリップに分かれたため、隣接フレームの到着差に許容幅を設けた。第3巡で再現した累積遅れによる直近音声の消失も修正された。最終版は隔離した実 App Server で推論完了と履歴確定まで通過した。

- 第3巡では20ms PCM、32ms 間隔の到着、15ms の許容幅、1秒の保持上限で、85フレーム目の直後（2.720秒）に履歴が空になった。第4巡は推定開始時刻が PCM 上の区間末尾より500msと保持幅の半分のうち短い方を超えて遅れた場合に、次の区間の開始を共通の受信時計に合わせる。同じ条件で9.6秒・300フレームを独立再試験し、85フレーム目を含む全回で最新20ms の PCM が元データと完全一致した。[受音履歴](../../../../../apps/soul/agent/src/ears/direct-audio-history.mjs)・[受音履歴の試験](../../../../../apps/soul/agent/src/ears/direct-audio-history.test.mjs)
- 到着差の許容は Discord の直接入力に最大15ms、かつフレーム長の75%まで適用する。20ms フレームの試験では欠損を示す40ms以上の到着間隔や、明示的な区間切れで別のクリップを使った。5ms フレームの独立試験でも短い揺れを連結し、1フレーム分の欠損と明示的な区切り、新着を残す既送確定を確認した。話者間の時刻と重なり、保持上限と世代切替、既存の STT 経路の分離も試験で確認した。累積ずれで区切る際の時刻は受信側での推定値になる。[Discord 受音](../../../../../apps/soul/agent/src/discord/discord-experience.mjs)・[Discord 受音の試験](../../../../../apps/soul/agent/src/discord/discord-experience-discord-i.test.mjs)

- Fire の受理番号を診断に引き継ぎ、既存 `diagnostic` SSE から送信結果を届ける。サーバーは列挙済みの状態、発話番号、有限の秒数、話者数、上限のフラグだけを音声診断に載せる。偽の状態や発話番号、余分なファイルパス・ラベル・話者 ID を渡した試験で公開されないことを確認した。[起動時の診断](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)・[サーバーの公開投影](../../../../../apps/soul/agent/src/cockpit/view-logic/fire-audio-log.mjs)・[SSE 試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server.test.mjs)
- ログの既存発話行を発話番号で更新し、対応行が無ければ発話番号付きの行を追加する。受理後の推論失敗は同じ発話行に追記する。不達理由を表示し、送信の通知を確認できない場合も区別する。README の手順はブラウザーの「準備・設定」→「ログ」で結果を確認できるよう更新された。[ログ行の投影](../../../../../apps/soul/agent/src/cockpit/ui/rows.mjs)・[UI の試験](../../../../../apps/soul/agent/src/cockpit/cockpit-ui.test.mjs)・[運用手順](../../../../../apps/soul/README.md)

## 設定と場の切替

- 配信と Discord の初期値は OFF。それぞれの変更を保存した後に取得設定を反映し、保存失敗時は HTTP 500 を返す。配信・Discord の両方で失敗後に設定と版が維持され、Discord の進行中の取得と採取済みスナップショットも維持される。SSE、設定 POST、GET が同じ状態を返す。実効モデルの対応可否が変わると版が進み、遅れて届いた旧版は画面で棄却される。再起動時は保存した値を復元する。[Cockpit HTTP と場](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)・[設定と場の試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server.test.mjs)
- 配信では耳を起こす前に取得を設定し、起動失敗・場の終了・サーバー終了で無効化する。Discord では同じ体験の選択を維持し、VC を移動・退出した時点で Wave 1A の世代を更新する。旧場の転写バッファ、別 VC、同一 VC への再参加、OFF→ON の前に受理された Fire は、新しい音声を取得できない。片方の準備を変更しても、他方で使っている取得設定は維持する。[場の取得と送信権](../../../../../apps/soul/agent/src/cockpit/venue/direct-audio.mjs)・[Discord 受音](../../../../../apps/soul/agent/src/discord/discord-experience.mjs)

## 発話推論と履歴

- Astra で開いている場の直接入力が ON のとき、通常の発話経路は一時スレッドを要求する。Wave 1B のアダプターが `thread/start` の実効 `ephemeral === true` を確認した場合に音声を許す。確かめられない場合は従来のテキストと画像で続行する。OFF にすると直接入力の未送信分を破棄し、次の Fire では以前の一時スレッドを廃棄する。次の Fire までに OFF→ON としても以前の一時スレッドは使わない。逆に、永続セッションのまま ON→OFF として Fire がなければそのセッションを維持する。VC 外で待つ間も同じ場の会話を維持する。[起動と発話の資源](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)・[会話モードの試験](../../../../../apps/soul/agent/src/cockpit/startup/conversation-audio-mode.test.mjs)・[Codex 入力の契約](../../../../../apps/soul/agent/src/mind/codex-session.mjs)
- Fire 受理時に場の送信権を取り、実際の `ask` 直前で採取する。送信前と成功確定時には Fire の所有状態、場の送信権、Wave 1A の実スナップショット `isCurrent` をすべて確認する。受理通知で `sent` を記録し、同じ音声を渡した推論が成功してから `acknowledge` を呼ぶ。再生完了は待たない。採取後の新着は次回へ残り、推論失敗や kill 中の遅い終端では境界を進めない。受理前の失敗は `inference-failed`、受理後の失敗は `sent` と `llm.audio.outcome` の `inference-failed` で区別する。ログの音声項目は状態、実 PCM の秒数・話者数・クリップ数、上限到達だけを記録する。音声準備済みの問い合わせのエラーは投影前に固定文言へ置き換える。[Fire の接続](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)・[音声の差分と診断](../../../../../apps/soul/agent/src/mind/fire-direct-audio.mjs)
- 配信の120秒の連続音声、180秒超過時の新しい側の採用、Discord の話者順と共通時刻上の重なりを試験で確認した。Discord の受音はボット自身を除外する。既存のテキスト・画面・OCR は主推論に残り、ASR と Decision は従来の経路、記憶と小タスクはそれぞれの入力を維持する。README には通常起動、両方の準備、VC の対象範囲、上限の指定、送信受理と推論成功の読み分けを記載した。[発話の試験](../../../../../apps/soul/agent/src/mind/fire-direct-audio.test.mjs)・[運用手順](../../../../../apps/soul/README.md)

## 検証

- 第4巡でレビュー担当が Cockpit、発話、会話モード、対応モデル、Codex アダプター、耳、Discord の対象テストを再実行し、851件が通過した。連続フレームの到着揺れと欠損、累積遅れでの受音時刻の再調整を含む2件も通過した。`git diff --check` も通過した。最終の Soul 全体は親担当が実ホストで実行し、2,735件が通過した。型検査と定例 Vitest 251ファイル・1,553件、依存と Soul 境界の検査も通過した。source organization の生理層の barrel 違反は親担当が HEAD でも再現を確認した。
- 親担当が隔離ブラウザーで両トグルの初期 OFF と個別 ON、Discord の送信対象説明、Astra から旧モデルへ変更後のトグル保持と対応案内を確認した。制限環境の初回は受理後に `workspace routing discovery failed` が起きた。実ホストの隔離 App Server では配信の合成音声5.874秒・1人・1クリップで `sent` と `acknowledged` を確認し、Fire 後の一時 WAV は0件だった。Discord の連続模擬受音でも9.46秒・2人の `sent` と `acknowledged`、Fire 後の一時 WAV 0件を確認した。実ブラウザーの発話行に「音声を送信（合計9.5秒、2人）」が表示され、この試行で上記の断片化を検出した。
- 最終版の隔離 Discord 試験は20msの絶対時刻に沿って、重なりを含む合成音声を送った。実 App Server が9.5秒・2人・2クリップを受理し、推論完了後に `acknowledged`。Fire 後の一時 WAV は0件。試験用の再生先を使い、HTTP で場を終了し、EOF 停止・再起動後の設定復元・隔離コピーと認証用およびセッション用一時領域の削除まで終了コード0で完了した。[隔離試験の詳細](../../../../../tmp/chappy-audio-latency-1212/wave-2-live-smoke.md)

## 残る本人確認

本人の設定・ロール・記憶、実マイク、実 VC と実参加者はレビュー検証に使用していない。普段の会話における間や声色の価値、体感遅延、長時間運転、外部サービスでの保持は今回の結果から判定できない。
