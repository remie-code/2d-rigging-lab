# 録測7と同じ30秒のCPUとメモリ

[再生側](replay.mjs) は両役を最小化し、子と出力が安定してから `await prepareCpu({ io, player: session, partner })` を呼ぶ。返された `timer.measure(zero)` を録測7の1,800件の送信・カウンタ取得と並行して実行する。`zero` はNodeの `performance.now()` による送信の起点。再生の成否を問わず `finally` で `await timer.close()` を呼ぶ。

- [計測制御](cpu.mjs) は開始前と終了後に両役の `io.processIds` で隔離Playerの所有関係を確認する。各役はルートからの子孫全体で、UnityやSpout送信子を含む。別の受信機、再生器、計測器は合計から除く。
- [専用子](cpu.ps1) で[計測器](cpu.cs)をコンパイルし、測定前に対象のプロセスハンドルを保持する。対象の終了や生成時刻の不一致、重複、子孫の入れ替わりや漏れが見つかれば試行を不採用にする。Toolhelpの親子関係は約250 msごとにも照合する。照合間隔が1秒を超えた試行は除外する。照合の合間に起動して終了した短命な子までは検出を保証できない。
- WindowsのQPCとNodeの単調時計は6回の往復のうち最短の往復の中点で対応付け、半幅10 ms以内を求める。開始・終了の各読み取りは30 ms以内で、読み取り中点と予定時刻の差はそれぞれ100 ms以内。計測時間には両中点の実際の差を使う。
- `cpuMs` は各対象のGetProcessTimesのカーネル時間とユーザー時間の差を足し、100 ns単位をミリ秒に換算した値。`cores = cpuMs / elapsedMs`、`machinePercent = 100 × cores / logical`。`logical` は全プロセッサグループのアクティブな論理CPU数。`observerCpuMs` は計測器自身の区間消費で別記する。
- `privateBytesStart` と `privateBytesEnd` はPROCESS_MEMORY_COUNTERS_EX.PrivateUsageの合計。プロセス専用のコミット量を前後で示す。物理メモリの常駐量や区間最大値は測定しない。ログには生のPIDやパスを記録しない。

## 実アプリを使わない確認

リポジトリ直下のWindows x64、Node 24、PowerShell 7、Python 3環境で実行する。既定は専用の親子2組を短時間動かす。30秒版の再現には同じシェルで次を実行する。

```powershell
$env:REPLAY_CPU_FULL = '1'
node --test experiments/player-stage-phase5/motion/cpu.test.mjs
```

## 隔離試験ログの再集計

`node experiments/player-stage-phase5/motion/cpu-compare.mjs <旧版run UUID> <候補run UUID>` は、両方の専用試験ディレクトリにある完了済みの `observation.jsonl` だけを読む。初回・再起動を別々に提示し、各条件の合算CPU時間を合算実時間で割って2試行分の平均負荷を求める。差は候補から旧版を引いたパーセントポイントで表す。役別の画面寸法が揃わない場合は `equalStageSizes` がfalseとなるため、差を同条件での変化と解釈しない。
