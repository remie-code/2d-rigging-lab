# W8 E　配信・Discordの回帰と3D同時稼働

[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)に沿って、統合・復帰と同時稼働を分担した。通常の登録・配布先を変更せず、外部への送信、実配信、実VCは行っていない。W8の変更は検証用に限る。

## 切替中の中断と再発話

[新しい4件](../../../../../experiments/chappy-stage3d-motion/verification/integration.test.mjs)、[固定発話](../../../../../apps/soul/agent/src/test-support/stage3d-speech.mjs)の既定動作5件、能力更新7件、Playerの既存6ファイル84件の計100件が成功した。以下はリポジトリ直下から実行する。Playerの試験はサンドボックス内でリンク作成が拒否されたため、通常権限で一時領域を使用した。

```powershell
node --test --test-reporter=dot experiments/chappy-stage3d-motion/verification/integration.test.mjs apps/soul/agent/src/channel/speech-motion-capabilities.test.mjs apps/soul/agent/scripts/verify-stage3d-speech.test.mjs
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts chappy-stage3d- stage-three-d.integration.test.ts speech-motion-distribution.test.ts hand-tracking.test.ts three-d-tracking.test.ts --reporter=dot
```

配信とDiscordの各場で、2D→空候補→3Dの途中で中断、逆方向でKILLを試した。実CockpitのHTTP・FireとループバックWebSocketを使用し、Player役のサーバー、身体別候補、会話判定、音声、Discordの接続先を模擬した。試験用に判定関数だけを差し替えられるようにした。

旧演技の受理応答を次の身体の候補通知より後に届けた。4件とも接続は1本のまま、旧音声を停止し、閉口指示を1回送信した（有効期間400ms）。旧版はbegin・playまでで止まり、新版は別の発話IDでbegin・play・endまで完走した。初回は先読みで2文目を判定する場合に期待値とずれた。先読みを許容し、旧発話の2文目が再生されないことを送信履歴で検査した。

独立審査で、終了後に残っていた接続数では途中の再接続を検出できないと判明した。[模擬サーバー](../../../../../apps/soul/agent/src/test-support/ws-double.mjs)に累積の接続受理数を追加して4件とも1回と確認した。同じサーバーに2回接続・切断する別の検査では、切断後の現存数は0で、累計は1から2へ増加した。

## 既存の実機・模擬結果との対応

| 項目 | 確認した範囲 |
| --- | --- |
| 既存2D・追跡 | [W1](wave-1-e.md)の2Dカタログ396通り、顔と手の入力分離、接続先交換と古い入力の破棄を今回も模擬で確認した。 |
| 発話と口形 | [W2](wave-2-e.md)では配信6文・Discord役2文で隔離UnityとSpout2受信機を実行。実際の話者・音声を使わず、固定母音と無音で検証した。 |
| 切替・障害復帰 | [W6](wave-6-e.md)では配信役の発話中に実2D→3D、IPC切断からの自動復帰、異常終了からの手動再試行、2Dへの復帰を実施。送信名と出力枠を維持し、専用受信機で再取得した。切替前後の可視画の間隔は約2.97〜9.38秒。Discordでの同じ実機試験はしていない。 |
| 復帰中の操作 | [W6 A](wave-6-a.md)・[B](wave-6-b.md)の再起動中の停止や保存失敗を含む試験と、[C](wave-6-c.md)の場別設定・観測の試験を参照。今回のPlayer回帰にも切断と復帰、出力設定の維持を含めた。 |

## 実機での3D同時稼働

Windows、RTX 4070 SUPER、Node、PowerShell 7で、[計測スクリプト](../../../../../experiments/chappy-stage3d-motion/verification/soak.mjs)から製品の `startThreeDRuntime` で隔離Unityを2体起動した。W6と同じ `Assembly-CSharp.dll`（SHA-256先頭 `90b3fde0`）を使用した。Remieは `apps/runtime-player/local/Phase3/models/remie-3d`、チャッピーは `apps/player-3d/local/chappy-w1-bind/models/runtime`。両方ともプレビューを閉じた専用Spout2出力で、各1080×1920、DXGI 28。実カメラや配信処理を通さず、追跡側に模擬の頭部・顎と固定の両手観測、自律側に待機姿勢・仕草・視線・開口を送った。

[W1](wave-1-b.md)で追跡と切替を確認し、隔離先にPlayer用のmanifestとbundleが揃っていたRemie v1.7を使った。[W7](wave-7-d.md)でUnity Editor上の別体格試験に使ったv1.8振袖版は同時稼働の対象外である。

8秒の予備試験と10分の本試験が正常終了し、[再集計](../../../../../experiments/chappy-stage3d-motion/verification/soak-report.mjs)も両方成功した。所要時間の指定はなく、今回は10分を選んだ。起動12.398秒、定常入力600.037秒、最終入力後の応答待ち77ms、停止483ms。両PIDの終了と専用送信名の解放を確認した。表は送信側で共通に計測できた599.992秒の映像と、約30秒間隔の20回のプロセスメモリ測定である。

| モデル | 送信枚数 | 平均fps | 送信間隔の95パーセンタイル／最大 ms | PrivateMemorySize64 初回→最終（最大） MiB |
| --- | ---: | ---: | ---: | ---: |
| Remie v1.7 GarmentKnot | 35,932 | 59.886 | 18.156／33.261 | 589.664→590.129（590.195） |
| chappy-33-lite | 35,938 | 59.897 | 18.873／45.134 | 1554.691→1556.230（1556.379） |

送信ごとのGPU完了待ち時間（95パーセンタイル／最大）はRemieが4.306／17.322ms、チャッピーが3.686／11.935ms。GPU使用率やVRAM使用量は測定していない。

各13,096回の入力を送り、顔の送信フレームと自律ログで全入力番号、手で13,096件の受領応答と最終番号を確認した。各更新の最大間隔は顔73.807ms、自律74.260ms、手の応答60ms。顔は最後の入力番号でのみ `Stale` に移った。自律入力の途中失効と応答タイムアウトは0。自律は `cinema-chin` に `chin-dip` を重ね、仕草の通知が60回あった。末尾61コマでも `Mouth_A` が変化した。手の観測の鮮度や描画、OBSでの受信fps、長時間のメモリリークの有無は判定していない。障害復帰はW6で別に検証しており、今回の同時稼働中に障害は挿入していない。

[顔の鮮度判定](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageInputInbox.cs)は入力の経過時間が100msを超えると `Stale` になる。最終入力後に送信を止めて終了を待つ条件と整合する。遷移時刻は記録されておらず、停止開始の前後までは確定できない。

実行ごとに `apps/player-3d/local/soak-*` が作られる。本試験の `soak-4IfMiL` に `run.json`、`tracking.log`、`host.log`、`host.csv` と各PIDの時刻記録を保存した。予備試験は `soak-kiVF02`。次の再集計コマンドは今回の保存先を指定している。標準出力を別途 `summary.json` として保存した。

```powershell
node --experimental-transform-types experiments/chappy-stage3d-motion/verification/soak.mjs --live
node experiments/chappy-stage3d-motion/verification/soak-report.mjs apps/player-3d/local/soak-4IfMiL
```

## 本人の実運用確認が残る項目

- OBSで二つの出力の透過、構図、切替・復帰後の再受信を確認し、映像の空白が許容できるか判断する。
- 実際の顔・手入力でRemieを動かし、両者を表示した状態でゲームやOBSと併用した際の動きと負荷を確認する。
- 配信・Discordで声と口形の同期、中断・話し直し、窓の消失と再選択、通常の配信時間を通した安定性を確認する。

[独立審査の記録](../../reviews/chappy-stage3d/wave-8-e.md)
