# Wave 5 のプロセス別負荷

Windows x64 と Visual Studio C++ の環境で、リポジトリのルートから実行する。

```powershell
.\experiments\player-stage-phase3\frame\w5\load\build.ps1
node --test experiments/player-stage-phase3/frame/w5/load.test.mjs experiments/player-stage-phase3/frame/w5/load-process.test.mjs
```

実機担当の試験コードが起動した Player、安定している子プロセス、専用受信機の PID を渡す。計測器は PID を列挙せず、指定されたプロセスと自分自身だけを対象にする。起動時に開いたハンドルを使い続ける。子の追加や入れ替わりは追跡しない。PID が終了して読み取れない場合は失敗として扱う。

1. 共通の開始マークの前に `await startLoad({ processes, outputPath })` で計測器を起動する。`processes` は `{ pid, role }` の配列。実機計測以外は `gpu: false` を渡す。`outputPath` は新規のローカル CSV とする。
2. 共通の終了マークを打ったら、対象プロセスを止める前に返り値の `stop()` を await する。開始時、約 1 秒ごと、停止時に記録する。起動と停止には各 5 秒の期限を設け、失敗時は専用の計測子のみを終了し、子の終了と記録先のクローズを待つ。
3. `analyzeLoad(csvText, { startTick, endTick, frequency })` に受信機の共通 QPC 区間を渡す。時刻の単位は生の QPC と毎秒のカウント数。UTC は照合用の Unix ミリ秒で、経過時間の計算には使わない。

`processes` に個別結果、`groups` に群ごとの集計を返す。役割が `receiver-` で始まるか `-receiver` で終わる場合は受信機群、`monitor` は計測器、`runner` は試験実行役の Node プロセス、他は Player 群。受信機群の内訳は専用 Chromium が `subgroups.browser`、常駐 Spout 受信機が `subgroups.spout`。試験実行役が別途起動する一時的な子プロセスの負荷は含まない。

集計区間の端は隣り合うサンプルを線形補間する。`sampleCount` は補間を含む採用時刻数、`maxGapSec` はその最大間隔。サンプル間で一時的に増減したメモリは把握できない。各 PID は同じ記録時刻から順に取得するため、読み取りには若干の時間差がある。

- `cpuCores` はカーネル時間とユーザー時間の増分を経過時間で割った平均使用コア数。1 は論理プロセッサ 1 個相当。
- `workingSetMiB` と `privateMiB` はワーキングセットとプライベートコミットの時間平均。前者の合算には共有ページの重複が含まれる。
- `gpu100ns` 列には各アダプターのノード順にプロセス別 RunningTime の生値を記録する。全システムの GPU 使用率は取得しない。ノードの順序は起動ごとに決まる。集計は同じノードの増分を対象 PID 間で足し、区間全体で最大のノードを選ぶ。

**GPU は参考値。** [Microsoft の構造体資料](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/d3dkmthk/ns-d3dkmthk-d3dkmt_querystatistics_process_node_information) はシステム予約扱いで、SDK 10.0.22621.0 のコメントはマイクロ秒、[別の公開ヘッダー](https://github.com/tigros/HookTools/blob/master/d3dkmt.h) は 100 ns としている。ここでは 100 ns と仮定して `gpuBusiestNodePct` を換算する。`gpuStatus` が `estimated` のときのみ数値を出す。情報取得不可やノード数の変化は `missing`、逆行は `reset`、どれかのサンプル間で 100% を超えた場合は `out-of-range`、全ノードの増分がゼロなら `no-activity` とし、GPU 値を null にする。100% 以下でも単位の正しさは保証されない。

初回の 3D 単独試行では定常区間より前に `calibrateGpu({pid,outputPath})` を呼ぶ。対象はその試験で起動した Unity の PID に限定する。アダプターごとに PDH の GPU Engine で物理番号 0、エンジン 0、種別 3D の完全一致カウンターを指定し、約 3 秒間の使用率と同一ノードの RunningTime 増分を比較する。いずれかが 1% 以上の組があり、その全組で PDH が 1～100%、換算値が 100% 以下、相対差が 20% 以内なら `consistent-with-100ns` とする。これは単位の桁違いを調べる補助確認で、他のノードやドライバーでの一致は保証しない。計測できない場合や不一致なら `unconfirmed` のまま残し、負荷比較には CPU とメモリを用いる。

## 補足試行での Unity の 3D エンジン

全ノードを照会する通常の負荷計測は、一つでもノードの読み取りに失敗すると、その PID の GPU 欄を空にする。初回の 3D 単独試行では事前照合で対象ノードの値を取得できた一方、定常区間の全ノード記録が欠落した。補足試行は別の実行ファイルで事前照合と同じ条件のノードに絞る。

1. 実機試行の外で `.\experiments\player-stage-phase3\frame\w5\load\build-unity.ps1` を実行する。通常計測のバイナリは更新しない。
2. 3D 単独と 3D・2D 併用の各補足試行で `await startUnityGpu({pid,outputPath})` を起動する。最初の 1 秒間で当該 Unity PID の物理番号 0、エンジン 0、種別 3D のうち活動のある 1 件を選ぶ。候補がない場合や複数の場合は失敗とする。戻り値の PID は通常の負荷計測に `runner` として追加する。通常の計測器を止めた後で補足計測器を止める。
3. `analyzeUnityGpu(csvText, window)` に同じ QPC 区間を渡す。CSV の `adapter` はこの起動内での列挙順。2 行目以降の PDH 使用率は前回から今回までの値で、区間と重なる時間に応じて加重平均する。生の RunningTime も同じ範囲で差分を按分する。各サンプル間でいずれかが 100% を超える場合や、平均が事前照合と同じ基準に合わない場合は `unconfirmed` を返す。数値は再検算用に残す。

比較対象はその Unity プロセスの当該 3D エンジンのみ。別のエンジン、2D や受信機の GPU 負荷、機器全体の使用率は含まない。補足試行では追加の照会が発生するため、元の試行と区別する。
