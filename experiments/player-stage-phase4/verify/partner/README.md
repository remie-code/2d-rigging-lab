# 通常版の相方を受信する

Windows / Node 24。A が普段の入口から相方を起動し、制御チャネルを開けて、Browser と制御チャネルの両方が未使用だと確認した場合に限って使う。A が知らせた通常版の相方の PID を指定する。受信側は Player の起動、操作、設定変更、終了を行わない。OBS と Cockpit 本体も起動しない。

合成試験はリポジトリ直下から実行する。アプリを起動せず、通信も行わない。

```powershell
node --test experiments/player-stage-phase4/verify/partner/partner.test.mjs
```

## 実行の順序

明示の試験開始後、Wave 3 の単体確認では次を実行する。引数は PID のみを数値で渡す。初回と終了直前の観測に続いて closed が出るまで待つ。

```powershell
node experiments/player-stage-phase4/verify/partner/run.mjs --single <相方PID>
```

Wave 4 は本人の Spout2 受信と並行して、標準入力を維持したまま次を実行する。相方の接続を保ち、各操作後に1行ずつ合図を送る。

```powershell
node experiments/player-stage-phase4/verify/partner/run.mjs --switch <相方PID>
```

1. 本人 2D の状態で起動し、自動出力 initial を待つ。
2. A が本人を 3D に切り替えた後で `three` を入力し、同名の結果を待つ。
3. A が 2D に戻した後で `returned` を入力し、結果を待つ。
4. 終了前の確認時に `finish` を入力し、closed を待つ。本人終了後に相方だけの継続を調べる場合も、この合図まで相方は稼働させておく。1回の待機上限は180秒。途中終了や順序違いは失敗とする。

## 何を確認するか

- 保存上の通常ロール、スロットロック、選択、Browser 専用設定を照合する。[Wave 0 の比較](../saved.mjs)で選択中の OBS コレクションと Cockpit の前回の保存先が通常設定に合うことを確認する。宛先はスロットから組み立て、外部から渡された URL は使わない。
- [所有者確認](owner.ps1)で通常実行ファイル、起動引数、作成時刻、ループバックの両待受ポートと接続元を検査する。各標本で同じ Player と受信側プロセスを再確認する。プロセスと TCP の照会は各時点の検査で、標本間の変化を全て記録できるわけではない。
- Chromium が直接取得する文書と WebSocket に対し、初回に確立済みの接続を1〜2本確認する。PID と送信元ポートの組はメモリー上だけで保持し、各標本で現在の CDP プロセス一覧と TCP の両端を照合する。初回から同じ組が少なくとも1本は確立し続け、もう1本のみ消失または Player 側 FIN_WAIT2・Chromium 側 CLOSE_WAIT を認める。新しい組、消失・終了中からの復帰は認めない。TCP 一覧だけでは各接続の用途は断定できないため、WebSocket が1回だけ開き、切断なく各標本前後で受信と描画が進むことも併せて要求する。集計には確立中の本数 `chromiumEstablished` と終了中の本数 `chromiumFinishing` を記録する。
- 受信中の再確認は、制御チャネルと Chromium が上記の条件を満たし、試験用 Node の Browser 側 HTTP が終了中の場合に限る。TCP の両端が照合でき、片側以上が FIN_WAIT1、FIN_WAIT2、CLOSE_WAIT、CLOSING、LAST_ACK のいずれかであることを求める。150 ミリ秒ずつ待ち、最初の検出から5秒を上限に保存設定と所有者を再照合する。第三者、照合不能、必須接続の欠落は直ちに失敗とする。終了時は別途、専用受信機の解放を確認する。
- [Cockpit と共通のクライアント](../../../../apps/soul/agent/src/channel/channel-client.mjs)で初回のサーバー応答と対応コマンドの広告を検査し、その後は切断とエラーを監視する。アプリケーションメッセージの送信を遮断する。制御コマンドが相方の動きに反映されることはこの試験では確かめない。
- 専用 Chromium は通常版の Browser Source に接続する。同じパッケージ ID の二人をリビジョン 844 と選択モデルで区別し、D3D11、WebGL2、1080×1920、透明・半透明・不透明画素、約1.2秒を空けた画像の差を調べる。ライブメッセージと描画件数の進行、再接続、切断、画像クリアも照合する。描画件数は通常約500ミリ秒ごとの報告による概算。最大間隔には観測時点までの末尾を含む。
- 同じ配信元の単一ファイル名の JS・CSS に限り、相対参照でクエリが空になる GET を認める。保護経路は認証クエリを照合する。メイン文書は Chromium で直接受け、CDP で応答を一旦停止し、指定の GET の初回 200 だけを許可する。他の HTTP 要求は接続を保持せず、リダイレクトを追わない。
- 画像はメモリー上だけで処理し、観測値は数値と真偽値に限定する。起動時に試験 ID を表示し、匿名集計を `apps/runtime-player/local/Phase4/verify/partner-<UUID>/summary.jsonl` に保存する。utcMs は各集計を書き出す直前の UTC エポックミリ秒。終了時には Chromium が CDP で報告した各 PID の消失と、両受信接続の解放を確認する。通常版の待受は A に引き継ぐ。

## 匿名診断の読み方

失敗表示は各観測名に CDP、設定の再読・比較、CIM、プロセス、待受、TCP、作成時刻、制御、Browser、状態取得、画像、進行などの失敗箇所を付ける。匿名集計の `ownerRetries` はその観測の再確認回数を示す。

- `owner.code` の 1 は入力、2 はプロセス一覧、3 は OBS、4 は Cockpit、5 は読み取れない Node、6 は Player 照会、7 は実行ファイル・引数・作成時刻、8 は TCP 照会、9 は待受、10 は Player 側の所有者またはアドレス、11 は反対側との照合、12 は結果の変換を示す。
- `owner.endpoint` の 1 は Browser、2 は制御。`owner.owner` の 1 は試験用 Node、2 は専用 Chromium、0 はそれ以外。`state` と `peerState` はそれぞれ Player 側と受信側の CIM TCP 状態番号で 0 は不明。`closingHttp` は最後に再確認対象となった接続の分類を示す。
- `owner.field` の 1 から 7 は順にロック、Browser、制御、選択、モデル、保存先比較、出力設定の最初の差分を表す。0 は分類外。

## 疑似ページでの切り分け

`node experiments/player-stage-phase4/verify/partner/loopback.mjs --fixture` は専用 Chromium と一時ループバックのダミー HTTP・WebSocket だけを使用する。通常版や保存先への接続を含まない。メイン文書を Playwright が合成した場合と直接受けた場合を名前解決ルールの有無と組み合わせ、直接受けた場合の接続とリダイレクト遮断を確認する。上記の通信なしの合成試験とは別に実行する。
