# Stage3D の GPU 完了待ちを比較する

## 測定前に固定する条件

隔離版、Remie v1.8、1980×1920、D3D11、非表示、ズーム1、パン0、追跡入力なし。髪揺れなどの通常更新を有効にしてキャプチャーを無効にする。速度測定には受信機も故障注入も使わない。診断版と試作版で同じ Unity バイナリを使い、変更するのは隔離用 DLL のみ。各試行は専用名と新規プロセスで逐次行う。

各版3回。送信確認後に5秒以上ウォームアップし、続く20秒間の子プロセス CPU 時間と送信を同一 QPC 区間で測る。CPU は1論理コアを100%とする。送信数÷実測秒数、送信間隔と GPU 完了待ちの中央値・p95・p99・最大を保存する。パーセンタイルには昇順の最近順位法を使い、版ごとに各指標の3試行の中央値、最小、最大を比較する。サンプル欠落・送信失敗・解放失敗のある試行は成功扱いしない。

通常時の判定は試行中央値で、診断版に対して送信 FPS の低下が3%以内、送信間隔中央値の増加が1 ms以内、p95 が2 ms以内、p99 が4 ms以内、CPU の増加が10ポイント以内。主指標の FPS の最大最小差が中央値の5%を超える場合はばらつきの原因を調べ、合格を保留する。GPU 待ちは短時間の確認期限の選定と遅延の分析に使う。

## 実行

リポジトリ直下で隔離版をビルドし、Node 24 で次を実行する。試験ごとの生データと集計は apps/player-3d/local/gpu-wait-* に保存される。

```powershell
node --experimental-transform-types apps/player-3d/tests/gpu-wait.mjs $model
```

## 初回の基準計測で決めた確認時間

診断版の初回は GPU 完了待ちの中央値 4.34 ms、p95 10.29 ms、p99 33.34 ms だった。初回確認の上限が2 msでは過半数が次回へ持ち越されるため、試作版では約1フレームの16 msを非共有コピー直後から共有コピー後まで通算する。次回以降は各描画イベントで1回だけ完了を確認する。非共有コピーが次回に持ち越され、その後に共有コピーを発行する場合のみ、新しい共有コピーに対して2 msまで確認する。

初回1・2試行の FPS に5%を超える差が出たため、両版とも最初の3試行で基準を超えた場合はその組を保存し、続けて3試行を一組として再測定する。再測定のばらつきが5%を超える場合、通常性能の合格は保留する。GPU 完了待ちの計測区間は診断版では共有コピーの Flush 後から完了まで、試作版では非共有コピーの Flush 後から共有コピーの完了まで。試作版ではロック取得と SDK 送信の時間も含む。

## 共有前後の確認

隔離版の試作 DLL でのみ、別プロセスからロック取得の可否を観測する。通常性能の数値には混ぜない。

```powershell
node --experimental-transform-types apps/player-3d/tests/gpu-wait.mjs $model tmp/stage3d-wait/probe.exe
```

30枚目の非共有または共有コピー後に1500 msの未完了を模擬する。待ちの計測区間の両端100 msを除き、2 ms間隔を目安にした取得試行数と成功数を記録する。完了から31枚目の送信までの取得成功数も別に記録する。共有後の待機中に取得できない場合、書き込み中の画像を読ませないことは確認できるが、受信継続は未達。プローブの正常終了を方式の合格とは扱わない。OBS の表示状態はこの試験では分からない。

## 失敗時の証跡

診断版の再測定2試行目（local/gpu-wait-OyMkk6/2.log、PID 18468）は runtime.stop() で 3D stop timeout（3秒）。Unity の終了時集計と sender、render、gpu の各 CSV は出力された。送信1102枚、欠落0、最後の render 行は outputActive=0。初回を除く最大 GPU 待ちは137.1447 ms。ネイティブ失敗の記録はなく、停止遅延の原因と停止応答の到達は未確認。成功試行として集計しない。

## 2026-12-26 の結果

Unity 2022.3.22f1、RTX 4070 SUPER、Remie v1.8（内部 modelId は remie-v1.7-garmentknot）。以下は各3試行の中央値と括弧内に最小〜最大。生データの所在は診断版 local/gpu-wait-m95Jws、試作版 local/gpu-wait-SGpt9V。各 build.json にモデル・Unity アセンブリ・ネイティブ DLL の SHA-256、各 runs.json に個別の測定結果、各 CSV に QPC の生データを記録した。

|指標|診断版|試作版|
|---|---:|---:|
|送信 FPS|59.91（55.22〜59.96）|59.64（58.89〜59.80）|
|CPU %|35.36（34.52〜43.64）|39.77（39.06〜51.79）|
|間隔中央値 ms|16.72（16.67〜16.86）|16.71（16.65〜16.73）|
|間隔 p95 ms|18.13（18.08〜24.79）|19.46（18.91〜19.62）|
|間隔 p99 ms|19.13（18.67〜49.43）|25.15（23.64〜30.15）|
|GPU 待ち中央値 ms|3.94（3.79〜4.34）|3.81（3.37〜4.40）|
|GPU 待ち p95 ms|4.75（4.67〜10.29）|6.36（5.86〜6.71）|
|GPU 待ち p99 ms|5.76（5.03〜33.34）|9.79（8.71〜13.12）|
|GPU 待ち最大 ms|8.57（5.52〜97.82）|34.11（18.89〜46.24）|

診断版の FPS の幅が中央値の約7.9%に達した。最初の組には他の CPU ビルドとの重なりがあり、影響量は不明。再測定では1回目が60.02 FPS、2回目で上記の停止失敗が起きた。初回の組同士では送信間隔 p99 の増加が6.02 msで上限4 msを超えた。ばらつきと再測定失敗のため差の原因は特定できず、通常性能の合格は保留する。

遅延時の生データは local/gpu-wait-78Dm0O。待ちの間も送信名を確認でき、終了後は消失を確認した。完了を記録した描画スレッド ID は各プロセスで1種類だった。共有後の待機中には受信側がロックを一度も取得できず、この段階で試作の採用判断を止めた。実 GPU 競合や OBS 受信中の表示は未確認。

|注入位置|待ち ms|待ち中の描画数|中央区間の取得成功／試行|次送信までの取得成功|復帰後の送信数|
|---|---:|---:|---:|---:|---:|
|共有前|1518.81|91|503／503|8|109|
|共有後|1501.51|90|0／488|8|113|

同じ作業環境での再現には試験時の tmp/stage3d-wait/baseline-native または candidate-native 内の StageSpout.dll を使う。隔離版の local/native-isolated と local/build-isolated/Stage3D_Data/Plugins/x86_64 に同じ DLL を配置してから上記の Node コマンドを実行する。診断版の計測用ソースは tmp/stage3d-wait/baseline-native/sender.instrumented.cpp。tmp と local の実行物・ログは Git 管理外。

## W2 で通常送信へ統合した差分

W1 の2段階確認と測定値は試作時の記録。W2 は通常送信で共有コピー後の完了クエリ1件に戻した。初回は約16 msまで確認し、未完了なら後続の描画イベントごとに1回確認する。非共有コピーや上流の GPU 処理の遅れも共有ロック保持中の待ちになり得る。private の境界は隔離版の明示的な試験注入時だけ有効。共有後に一時的に取得できないことは許容し、復帰時の取得機会と画像、ほかのソースへの影響を別に確認する。

隔離版の W2 用 DLL は tmp/stage3d-wait/w2-native、互換の計測関数を追加した診断版は tmp/stage3d-wait/w2-baseline。Unity 2022.3.22f1 で隔離版をビルドしてから DLL を上記2か所へ配置する。通常性能の判定基準は W1 と同じ。起動時の登録と最初のモデル画像の期限、親の制御5秒と全体停止3秒は維持した。停止中もイベント4で完了を再確認し、解除確認が2秒を超えれば失敗を通知する。

別の観測用に、専用名を指定して動く隔離版を20秒維持する例。遅延は300枚目から5秒。0を指定すれば注入しない。起動時の待ちや処理負荷で開始時刻は前後するので、実際の遅延区間は stage3d-output.log と CSV で確認する。

```powershell
$name = "RiggingLab-Stage-test-$([Guid]::NewGuid())"
node --experimental-transform-types apps/player-3d/tests/gpu-wait-session.mjs $model $name 20 5000 300
```

短縮スモークの記録は local/gpu-session-QfMz21。30枚目の共有後に1.5秒の遅延を入れ、1000 msで delayed、1500 msで recovered を記録。転送中の30枚目の入力番号は0、31枚目は42に進んだ。親と子の停止、登録消失を確認した。

## W3 の隔離機能試験

```powershell
./apps/player-3d/tests/host/test.ps1
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts src/main/stage/three-d/three-d-runtime.test.ts
node --experimental-transform-types apps/player-3d/tests/gpu-wait-cases.mjs $model
```

ホスト試験合格、親プロセス回帰試験40件合格。ログは tmp/stage3d-wait/w2-host.log と w2-parent.log。親の停止手順は既存の解放要求、停止応答、プロセス終了確認を使用する。解放要求の失敗を受けたら停止成功を返さないことを回帰試験に追加した。

2026-12-26 の Unity アセンブリ SHA-256 は `15DB27122884258562C2B652C4813D4E7DF8FAB73810F78640C7678A3C290EC3`、試験 DLL は `88D4F84E85AAA1FF47E275EF0C92173AD0E6AB535FF528FA8B61F2606E945240`。共有後の100枚目に遅延を注入した。試行ごとの入力、送信連番、登録確認の開始・終了時刻、待機区間は unity.samples.json、unity.*.sender.input.csv、unity.json に記録した。Windows の高分解能時刻を照合し、待機中に ping と隔離名簿確認の両方が完了した回数を数えた。名簿照会には 1980×1920、DXGI 28 の共有テクスチャーを開き、照会の前後に送信名を確認する既存の inspect を使用した。

| ケース | 待機中の登録確認 | 復帰後の登録確認 | 100枚目→101枚目の入力番号 | 最終復帰後の送信枚数 |
|---|---:|---:|---:|---:|
| one（1秒） | 1 | 1 | 61→97 | 39 |
| three（3秒） | 3 | 1 | 59→158 | 39 |
| five（5秒） | 4 | 1 | 60→224 | 48 |
| ten（10秒） | 9 | 1 | 60→385 | 39 |
| consecutive（1.5秒×2回） | 1（初回区間） | 1 | 59→111 | 41 |

上記と stop の記録は local/gpu-cases-O14Hvv。待機中に頭を振り口を開けて閉じ、表示位置も動かした。新規転送時はすでに閉じた口と最後の向きの入力に進み、その後も開口中の入力番号へ戻らなかった。入力番号は Unity の描画命令と転送開始をひも付ける。画像自体は OBS 側で別に確認する。stop では1.8秒の注入中に停止し、総待ち1813 msで stopped を記録し、親の停止要求から約972 msで成功した。

後半の記録は local/gpu-cases-NRqFlG。同じ送信名を使用し、全試行でプロセス終了と名簿からの消失を確認した。

- disconnect は制御ソケット切断後に総待ち1813 msで stopped を記録し、親は IPC 切断のため正常停止とは扱わなかった。
- device は総待ち1812 msで failed、GetData の模擬値 0x887A0005、cleanup=ok、親の OUTPUT_FAILED を確認した。実際のデバイス削除は起こしていない。
- unconfirmed は10秒の遅延中に停止。親の停止開始から約2151 msで OUTPUT_FAILED、ログは release-unconfirmed、waitMs=3062、frames=99。restart では同じ名前で再び起動し、送信確認後に正常終了した。

切断試験の初回はソケットの close 通知前に stop を送ったためエラー文言が異なった。次の local/gpu-cases-uT1j8s では破棄後にも試験用入力を流し、送信時に同期例外となった。実運用の入力側は three-d-tracking.ts の send で閉鎖時の例外を処理している。親消失の試験では入力を止め、ソケットの close 通知を待ってから終了を確認するよう修正し、後半4件を再実行した。

## W3 の通常性能と実負荷

W2 の Unity アセンブリを共用し、診断版 DLL は `C3B0BAC758A6809E6E39D70CA1A7074BFDA33330A8B910CCCAA411AB20C4CDCC`、候補 DLL は機能試験と同じ。両版とも共有コピーの Flush 後から完了までを GPU 待ちとした。起動条件、計測時間、反復、合格基準は冒頭の通り。各3回の中央値と最小〜最大を記す。

| 指標 | 診断版 再測定 | 候補 再測定 |
|---|---:|---:|
| 送信 FPS | 59.945（59.652〜59.986） | 59.977（59.687〜59.990） |
| CPU % | 41.87（37.57〜43.17） | 40.38（37.65〜42.41） |
| 間隔中央値 ms | 16.668（16.591〜16.687） | 16.691（16.662〜16.730） |
| 間隔 p95 ms | 18.230（17.899〜18.277） | 18.017（17.951〜18.650） |
| 間隔 p99 ms | 18.928（18.296〜23.288） | 18.407（18.383〜21.809） |
| GPU 待ち中央値 ms | 4.143（3.966〜4.271） | 4.117（4.109〜4.190） |
| GPU 待ち p95 ms | 5.081（4.644〜5.221） | 4.821（4.801〜5.122） |
| GPU 待ち p99 ms | 5.674（4.976〜6.474） | 5.211（5.039〜6.687） |
| GPU 待ち最大 ms | 6.125（5.137〜14.248） | 6.165（5.649〜13.284） |

再測定は両版とも FPS の幅が中央値の1%未満で、全ての通常性能基準を満たした。各組の summary.json、runs.json と個別 CSV は local/gpu-wait-taLZxJ（診断版）、local/gpu-wait-TzRT73（候補）にある。初回の失敗を以下に残す。

- 診断版初組 local/gpu-wait-LNhx2a は59.96、55.94、59.90 FPS で幅が約6.7%。事前の基準で再測定した。
- 候補初組 local/gpu-wait-p2F8Jz は1試行目で親の3秒の停止期限を超過した。1.stop-failure.json の exitConfirmed は true、送信1555枚、最終 GPU 待ち3.38 ms、最後の2描画は outputActive=0。計測区間の終わりから約229 ms後に最後の描画を記録し、その後に Unity の終了時メモリー集計が残った。GPU 待ちや解放失敗を示す記録はなく、停止応答の到着や終了遅延の原因は未確定。以後の試験では期限超過時に停止応答、正常終了、登録状態も記録するようにした。失敗した試行を成功数には含めない。

実 GPU の追加負荷は別名の隔離版2プロセスを同時に動かし、遅延を注入せず12秒間計測した。local/gpu-load-O1LM2Z/results.json で両方とも59.97 FPS、GPU 完了待ちの最大は5.68 msと5.57 ms。16 ms以上の待ちは一度もなく、実負荷による長時間未完了は再現しなかった。

通常の隔離試験は batchmode で GfxDevice の threaded=0、jobified=0。配布版と同じ起動引数での補完試験は Windows の起動時非表示指定と previewVisible=false を使い、threaded=1、jobified=1 を確認した。local/gpu-cases-4qcytH の five は5秒の待機中に名簿を4回確認し、入力59から223に進み、復帰後44枚を送信した。完了を記録した全144枚の描画スレッド ID は42724。stop は待機中の停止要求から約953 msで成功し、全100枚で ID は32060。いずれも終了後に登録消失を確認した。

```powershell
node --experimental-transform-types apps/player-3d/tests/gpu-wait-load.mjs $model
$env:STAGE_TEST_WINDOWED = '1'
try {
    node --experimental-transform-types apps/player-3d/tests/gpu-wait-cases.mjs $model five stop
} finally {
    Remove-Item Env:STAGE_TEST_WINDOWED
}
```

## W4 の製品版確認

2026-12-26、通常の build.ps1 で作成した成果物と反映先の両方で checkStage3dResources に合格した。Assembly-CSharp.dll と StageSpout.dll で StageTakeWaitEvent の存在と、試験用環境変数、計測関数、隔離用名簿の識別子が含まれないことを確認した。ビルドと検証のログは tmp/stage3d-wait/w4-build.log と w4-check.log。

本人用 trackingHost と Stage3D が起動していないことを確認し、稼働中の autonomousHost とその子プロセスを維持して、apps/runtime-player/dist/win-unpacked/resources/stage3d のみを反映した。旧版は tmp/stage3d-wait/deployment-9338cc5116164f1c97e5b996e87cfbb6/previous-stage3d に退避。旧版と新版それぞれ130ファイルのハッシュ一覧と smoke.log を同じ退避先の親ディレクトリに保存した。

配布先で Remie v1.8 を非表示・本番引数で起動し、送信前の専用試験名の不在、送信中2回の登録と1980×1920、DXGI 28、ping、停止応答、プロセス終了、登録消失を確認した。停止は約396 ms。Unity ログは tmp/stage3d-wait/installed-KwEJL6/unity.log。実配信中の長時間動作と利用者による確認は別途必要。
