# 隔離リハーサルの受信確認

Wave 1 の合成試験は、リポジトリ直下から Node 24 で実行する。ネットワーク・GPU・実行ファイルを使わない。

```powershell
node --test experiments/player-stage-phase4/verify/observe/observe.test.mjs
```

## Wave 2 の接続順

[起動担当の入口](../runtime/run.mjs)から呼ぶ。通常スロット、OBS、通常版の Cockpit には使わない。初回・再起動の各回で `apps/runtime-player/local/Phase4/verify/<UUID>/first` または `restart` を新設し、TEMP と TMP もその場所にする。専用スロットは各人に別の `test-<UUID v4>` を割り当てる。隔離版の Player、Unity、Spout helper と各接続先を起動担当が照合する。

1. 相方の自律動作と Browser 出力が有効になったら `openPartner({control, slot, browser, channel, dir, expectedView, neutral, report})` を呼ぶ。必須の `expectedView` には相方の選択モデルの保存構図 `plan.autonomousHost.framing[plan.autonomousHost.model.modelId]` を、`neutral` には移行候補から [neutralClips](../runtime/guard.mjs) で取得した中立モーションの配列を渡す。任意の `report` は起動時の匿名固定コードだけを受ける。新規作成した設定のポートと認証情報が実際の経路に一致した場合だけ、専用 Chromium と [Cockpit のチャネルクライアント](../../../../apps/soul/agent/src/channel/channel-client.mjs) を接続する。
2. 本人を起動する前に `openHost({slot, dir})` で [Phase 3 の隔離受信機](../../../player-stage-phase3/frame/w4/README.md) を開始し、同名送信の不在を確認する。本人の環境変数 `STAGE_TEST_2D_FRAME_TIMES` と `STAGE_TEST_FRAME_TIMES` はそれぞれ dir の下の twod と unity を絶対パスで指定する。固定姿勢を有効にする `STAGE_TEST_CAPTURE_DIR` は渡さない。
3. 初回は initial、three、returned の順、再起動は restart のみ。対象モデル、構図、出力経路、送信プロセスを照合し、`await host.check(label, ownerPid)`、`await peer.check(label)` の順に呼ぶ。3D の PID は Unity、2D は送信ヘルパー。切替操作の直前に `await host.mark("switch3d")` または `await host.mark("switch2d")` を呼ぶ。
4. 本人終了後に `await host.close()` で送信の解放と記録を検算する。続いて `await peer.close()` で相方の新しい基準値を採り、5秒以内に同じ接続で診断、描画、ライブ入力の受理と WebSocket 受信が進むことを確認する。両接続が閉じた後、相方を終了する。失敗時も各 close は finally から呼ぶ。公開できる値は観測関数の要約に限り、画像、モニター行、CSV、個人設定、未加工の例外は出力しない。

## 判定と限界

- 相方の基底構図は毎回保存値と厳密に照合する。Browser には [Stage Presence](../../../../apps/runtime-player/src/main/presence/stage-presence-drive.ts) による姿勢連動と[中立モーション](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/speech-motion-playback.ts)が加わる。実効強度を s（無効時は0）として姿勢連動の拡大率は基底の ±0.15s² 以内、[ズームに伴う中心補正](../../../../apps/runtime-player/src/shared/stage-frame.ts) を除いた左右の移動は ±200s² 論理画素以内とする。
- 中立モーションは Stage Presence が無効でも上下と倍率を変えられる。移行候補から持続姿勢と一時動作の2層について、絶対値のキーまたは先頭キーからの差・比率と[遷移時の慣性の上限](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/motion-transition.ts)で範囲を求める。倍率は姿勢連動と掛け合わせ、上下は中心補正を除いて照合する。これは範囲の検査で、どのモーションがいつ選ばれたかや各フレームの厳密な軌道は再現しない。発話モーションは送らない。
- 専用 Chromium の描画開始後と終了直前に CDP からプロセス一覧を取得し、両時点の PID の和集合について終了後 10 秒以内に全て不在となることを検査する。要約には件数だけを残す。
- 本人の受信は同一名称、1080×1280、RGBA で確認する。受信機の標本は 16×24 点。空白の開始は名前の不在か全標本ゼロが初めて記録された時刻、終了は新しい接続で最初にゼロ以外の標本を取得した時刻。両者の差が unavailableMs。開始を観測しなければ null。変更のない取得も含めて最後の旧画像から最初の新画像までの差を併記する。切替マークは受信機のコマンド処理時刻で、実際のクリックや OBS の表示時刻とはずれる。
- 全画像は透明黒、半透明、不透明の画素数と各辺の余白を調べる。余白ゼロなら画像を目視で確認する。復帰時の 2D は、初回 2D と比較した差が各 2D と 3D の差より小さいことを確認する。再起動時の受信機の内部ラベル after-partner は既存検算用の2枚目で、相方はまだ稼働中。透過の合成方法や衣装の見切れは OBS での確認が残る。
- 本人の全画像取得から 0.5 秒後に始まる 5 秒間で [Phase 3 の集計](../../../player-stage-phase3/frame/w5/README.md) を使う。QPC 時刻で各受信に先行する最新の送信を対応づけ、同一送信は一度だけ数える。窓内の受信機による取得を必須とし、取得数と両端を含む最大取得間隔を記録する。入力未接続の 2D で区間内の送信がゼロなら noTransfers を返す。画像保持、更新の停止、入力中の性能は区別する。3D 描画は Unity の描画命令提出。CPU・GPU 負荷、実入力時の fps、実 OBS の遅延は測らない。
- 相方は専用 Browser の1接続で受け取ったライブフレームの最大到着間隔と、描画件数の増加を報告した診断の最大間隔を記録する。後者には通常約 500 ms の診断周期が含まれる。描画 fps は前回確認から今回までの診断差で、本人の固定区間とは異なる。各確認で制御チャネルに横向きの一時操作を1回送り、応答、サーバーのイベント履歴、前後の透過画像の変化を照合する。自律動作も画像を変えるため操作単独の効果や連続した全画素の変化は保証しない。通常環境での Cockpit 本体の継続確認は別途必要。
