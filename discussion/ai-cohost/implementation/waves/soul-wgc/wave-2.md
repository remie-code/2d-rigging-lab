# Wave 2　選択窓を共有する仕組み

2026-12-20。独立実機レビュー第2巡で合格。[独立レビュー](../../reviews/soul-wgc/wave-2.md)・[4 Wave 計画](../../orchestration/soul-wgc-wave-plan.md)・[合意した挙動](../../../architecture/window-capture.md)・[初回の単独検証](wave-1.md)

対象は `codex/soul-wgc` の起点 `d536441f` と Wave 1 の変更。Gnome A が実装と一次試験、Review-Sylph が独立検証、Orch-Sylph が結果を集約する。専用作業ツリーに依存関係がなく、オフライン導入でキャッシュが不足したため、同じロックファイルの既存環境から `apps/soul/agent/node_modules` を独立コピーした。直接依存7件の版とモジュールの読み込み先を照合した。

## 対象と状態の扱い

配信と Discord のタイトルは[共通の処理](../../../../../apps/soul/agent/src/eyes/window-title.mjs)で空白だけの入力を解除とし、それ以外は前後の空白も残す。配信 POST の試作差分を見直し、[設定ファイル](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs)の別々のキーと [Discord の検査・復元](../../../../../apps/soul/agent/src/discord/discord-experience.mjs)にも適用した。既に末尾の空白を失った設定は窓を選び直して保存する必要がある。

[共通セッション](../../../../../apps/soul/agent/src/eyes/window-capture-session.mjs)は `status()` で状態を返し、値が変わったときだけ通知する。窓のタイトルは個別の設定から読む。画面表示と実際の利用箇所への接続は Wave 3 で扱う。

| 状態 | 準備画面の表記 | 条件 |
| --- | --- | --- |
| `unset` | 未設定 | 取得元が未指定、またはセッションを停止した |
| `waiting` | 待機中 | 選択後または復帰後、最初の取得成功を待つ |
| `capturing` | 取得中 | 現在の窓と取得結果を照合して成功した |
| `minimized` | 最小化中 | 最小化を検知し、以前の画像を無効にした |
| `notFound` | 対象なし | 窓がない、同名で区別できない、または指定した音声の窓が未確定 |
| `failed` | 取得失敗 | 取得プロセスの停止、時間切れ、通信異常など |

## 要求が重なったとき

履歴・発話・OCR のうち、同じタイミングで取得処理に渡せる要求はまとめる。同じ解像度なら結果を共有し、長辺 1024 と 1474 の両方が要るときは同じフレームと撮影時刻から二つの JPEG を作る。処理開始後に届いた発話の要求には新しいフレームを取得する。窓・場・音声の固定先が変わったら旧世代の結果を無効にする。

## 静止窓と GPU の調査

Wave 1 の方式では静止した合成窓（1280×720）で取得のたびにセッションを開き直した。同一プロセスで再オープン 0、10、30、60、90 回時の Windows の GPU Process Memory 専用カウンターは 17、54.5、129.5、242、354.5 MiB。フレームプールやデバイスの解放方法を変えても同様の傾向だった。別の切り分けで、同じ PID のカウンターが 17 → 54.5 MiB と増えた間、DXGI のプロセス使用量はローカル 11.375 MiB、非ローカル 4.379 MiB で一定だった。

Microsoft は [GPU Process Memory の値が実際の利用量から外れる事例](https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/gpu-process-memory-counters-report-wrong-value)を公開している。今回の増加の原因が同じかは特定できていない。再オープンの回数と [DXGI の CurrentUsage](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_4/ns-dxgi1_4-dxgi_query_video_memory_info)も照合し、専用カウンターの増加だけでリークの有無を判定しない。

静止窓では毎回セッションを作り直す代わりに、同一対象で最も新しい有効な WGC フレームを1枚だけ保持する方式を試した。第1巡では更新が 100 ms 以上なく、要求後にさらに 20 ms 以上待っても新しいフレームがなければ、保持したフレームから要求時に JPEG を作った。この待機条件は第2巡で変更した。実フレームの時刻 `capturedAtMs` と要求時刻 `requestedAtMs` を区別する。更新が途絶えた状態と静止した窓は通知だけでは区別できないため、無更新が10秒を超えた後の要求でセッションを再検証する。

## 第1巡の検証版と再現手順

SHA-256 先頭16桁は [C++](../../../../../apps/soul/agent/native/wgc/wgc.cpp) が `9A824EA3721ADFE8`、実行ファイルが `C50987519C0BBF9B`、[Node 通信](../../../../../apps/soul/agent/src/eyes/wgc-capture.mjs)が `DE6098AA022A1D84`、共通セッションが `4D13931027C35AE8`。Wave 1 と同じ Windows 環境・通常権限で、[ビルド手順と利用契約](../../../../../apps/soul/agent/native/wgc/README.md)に沿って検証した。作業ツリーのルートで実行したコマンドを示す。

```powershell
.\apps\soul\agent\native\wgc\build.cmd
node --test apps/soul/agent/src/cockpit/cockpit-server.test.mjs apps/soul/agent/src/cockpit/cockpit-server-discord-g.test.mjs apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs apps/soul/agent/src/cockpit/cockpit-settings-store-discord-g.test.mjs apps/soul/agent/src/discord/discord-experience-discord-g.test.mjs apps/soul/agent/src/eyes/*.test.mjs apps/soul/agent/src/cockpit/venue/window-audio.test.mjs apps/soul/agent/src/window-audio/window-audio-capture.test.mjs apps/soul/agent/src/cockpit/cockpit-settings-store.test.mjs
node apps/soul/agent/scripts/wgc/check.mjs
node apps/soul/agent/scripts/wgc/check-shared.mjs
node apps/soul/agent/scripts/wgc/check-static.mjs
```

実装担当による関連試験は 442/442 件、合成窓を使う3本の実機試験も成功した。初回の独立指摘を受け、次の点を修正して再試験した。

- 音声側が固定先を変えた後は、遅れて届いた旧窓の要求に固定先の変更を許さない。発話で回復した直後に旧エラーが残る不具合を直し、履歴と OCR の再試行も再開する。音声デバイスの説明に入った無関係な変更を除いた。
- アイドル時のネイティブ例外はプロセス終了として通知し、直前の成功状態と画像を失効させる。最小化の応答と復帰またはサイズ変更の通知が同時に届く場合も、後の状態を維持する。
- 取り出した時刻と実フレーム時刻の両方で古さを確認し、出力直前にも10秒の上限を検査する。再検証は1要求1回に限り、確認できなければ時間切れで失敗する。実フレーム時刻が同じ画像を履歴に重複させない。[共通セッションの試験](../../../../../apps/soul/agent/src/eyes/window-capture-session.test.mjs)

## 第1巡の共有試験と静止窓の実測

[共有試験](../../../../../apps/soul/agent/scripts/wgc/check-shared.mjs) は 1280×720 の合成窓で長辺 1024 と 1474 を1組にして、500 ms ごとに10組ずつ取得した。小さい入力は拡大せず、後者の出力長辺は 1280。処理時間は両方の結果が戻るまで。CPU は16論理 CPU 全体への割合、GPU は最繁忙エンジンの平均、メモリは取得プロセスのワーキングセットの観測最大値。実装担当の測定では色を変えた直後の8要求も全て変更後の色になった。独立レビューでは、同じ負荷試験の後に色を切り替えた直後の画像が期待色と一致せず、第1巡で要修正とした。負荷試験を省いた独立の40回では再現しなかった。

| 要求の順序 | 子へ送った回数 | 再オープン | 中央値（最短～最長） | CPU | GPU | メモリ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1枚目の応答後に2枚目を要求 | 20 | 0 | 67 ms（66～69） | 0.188% | 0.1003% | 54.20 MiB |
| 同時に両方を要求 | 10 | 1 | 40.5 ms（28～44） | 0.187% | 0.0550% | 50.93 MiB |

[静止窓の試験](../../../../../apps/soul/agent/scripts/wgc/check-static.mjs)では、同一 PID に91回要求した。1、11、31、61、91 回目で再オープンの累計は 0、0、0、1、2 回、Windows の専用カウンターは 17、17、17、20.75、24.5 MiB。DXGI はローカル 11.375 MiB で一定、非ローカル 4.363 → 4.379 MiB。ワーキングセットは 50.71 → 51.02 MiB、ハンドル数は434で一定。実フレームの時刻は3種類で、受信時点の最大経過は 9,989 ms だった。停止後に同じ PID が残らないことを確認した。

無通知の障害が起きた直後は、再検証まで静止とみなす可能性が残る。撮影枠がちらつくか、OBS に映るか、長時間の資源使用量が安定するかはこの試験からは判断できない。

## 第2巡　静止状態から絵が変わる瞬間

第1巡で色が一致しなかったため、静止した窓の変化を待つ時間を見直した。要求前から絵が止まっていても、要求後に 100 ms の無更新を確認してから以前の実フレームを使う。JPEG 化の間に新しいフレームが届いた場合も古い絵を破棄する。要求後に新しいフレームが届けば 100 ms の経過を待たない。

変更したファイルは [C++ 本体](../../../../../apps/soul/agent/native/wgc/wgc.cpp)（SHA-256 先頭 `6CA39E7F2FC31845`）、[手順書](../../../../../apps/soul/agent/native/wgc/README.md)、[共有試験](../../../../../apps/soul/agent/scripts/wgc/check-shared.mjs)の3件。実行ファイルは `9A1729B6EF822968`。Node 通信・共通セッション・自動試験は第1巡と同一。実装担当は前記の実機試験3本を再実行した。

- 合成窓では初回 315 ms、静止 110/111 ms、背面 111 ms、サイズ変更 113 ms、最小化復帰 221 ms、再生成 304 ms。負荷試験の直後に絵を切り替え、32/32 回で変更後の色と進んだ撮影時刻を確認した。応答は 19～38 ms。
- 静止時に2サイズを直列に求めると、20要求で再オープン0回、中央値 223 ms（221～225）、CPU 0.131%、GPU 0.0984%、ワーキングセット最大 50.69 MiB。同時に求めると10要求で再オープン1回、中央値 117.5 ms（42～120）、CPU 0.168%、GPU 0.0487%、ワーキングセット最大 50.96 MiB。
- 静止窓の1、11、31、61、91回目で再オープン累計は 0、0、1、2、3 回。実フレーム時刻は4種類、最大経過 9,972 ms。Windows の専用カウンターは 17、17、20.75、24.5、28.25 MiB で、DXGI はローカル 11.375 MiB で一定、非ローカル 4.363 → 4.379 MiB。ワーキングセット 50.66 → 50.95 MiB、ハンドル数 433 → 432、停止後に PID の消滅を確認した。

独立レビューでは単独・静止・共有の順に同じ版を再試験した。第1巡で失敗した条件を含め、二解像度の20組を実行した直後に色を変える32回が全て成功し、実フレーム時刻も前進した。色変更時は 18～39 ms、静止中の2サイズ同時取得は中央値 118.5 ms。91要求で再オープン3回、実フレーム時刻4種類、最大経過 9,999 ms。最小化・復帰・再生成・異常終了後の再開も確認し、取得プロセスの残存は0件だった。
