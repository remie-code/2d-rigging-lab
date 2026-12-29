# Wave 6 A　専用環境の導入と日記索引の実測

2026-12-29 ｜ [計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [日記索引](wave-2-a.md) ｜ [長い記録の再生](wave-3-c.md) ｜ [実行管理](wave-4-a.md) ｜ [ローカル検証](../../../../../apps/soul/agent/src/long-term-intuition/verify-local.mjs)

**この端末に照合専用の環境を導入し、既定の設定読込から実日記の索引を作成した。** 2,901経験の初回準備は57.627秒。照合用の別プロセスを起動し直すと、12,142文をすべて再利用して14.446秒で準備できた。既存の Cockpit は終了も再起動もしていない。起動中のアプリへの反映と実配信での本人の反応は、この担当の実測範囲に含まれない。

## この端末だけに置いたもの

以下のパスは `apps/soul/agent/` からの相対。事前に対象2ディレクトリが未作成で、親が物理ディレクトリ、C ドライブ空き約128 GB、対応する環境変数が未指定であることを確認した。

| 場所 | 内容と検証 |
|---|---|
| `vendor/long-term-intuition/venv/` | 既存 Python 3.11.0 で `-m venv --without-pip --copies` を実行。実験用の同版 Python の site-packages から pip、既存バイトコードとキャッシュを除き、18,174ファイルを複製。仮想環境の実行ファイルと設定は新規作成した。 |
| `vendor/long-term-intuition/ruri-v3-310m/` | 既存の Ruri v3 310m の重み、設定、トークナイザー、版の5ファイルを物理複製。各ファイルの SHA-256 が元と一致した。 |
| `vendor/long-term-intuition/local.json` | 既存ファイルがないことを再確認して上書き禁止で作成。`python` は上記 venv の `Scripts/python.exe`、`modelDir` は上記モデルの絶対パス。通常の `resolveRuriPaths()` が両方を選ぶことを確認。ユーザー環境変数や他アプリの設定は変更していない。 |
| `tmp/long-term-intuition/` | [通常の索引](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs) 1ファイル、38,078,322バイト。本文や照合結果ログを保存しない。 |

複製元はローカルの `../experiments/long-term-intuition/tmp/` 以下の `vision/venv/Lib/site-packages` と `recall/bath/ruri-v3-310m`。最終的な専用環境は新規のバイトコードと設定を含め20,557ファイル、8,887,641,862バイト。全階層で再解析ポイントとハードリンクは0件。隔離モードの Python で torch 2.8.0+cu128、transformers 4.57.6、NumPy 2.3.5、tokenizers 0.22.2 がすべて専用環境から読み込まれ、モジュール探索先・読込元に実験フォルダがないことを確認した。実験フォルダを移動・削除しての試験はしていない。ベースの Python 3.11 と GPU ドライバーは端末の既存環境に依存する。

専用環境は agent の `.gitignore` の `vendor/`、索引はリポジトリの `.gitignore` の `tmp/` に該当。実在する設定ファイルと索引を `git check-ignore` で確認し、両ディレクトリの `git status --short -uall` は0件。リポジトリを別の場所へ移す場合は専用設定の絶対パスも見直す。

## 実日記での準備と連続照合

既に準備された1ロールを読み取り専用で使用。日記の初期化・保存・コミットは呼ばない。実行前後の HEAD は同じで、日記の作業木の変更は前後とも0件。モデルの自動取得や追加の外部処理は行っていない。

| CUDA での準備 | ワーカー起動 | 合計 | 新規文 | 再利用文 |
|---|---:|---:|---:|---:|
| 新しい専用索引 | 13.342 秒 | 57.627 秒 | 12,142 | 0 |
| ワーカーを作り直した後 | 13.696 秒 | 14.446 秒 | 0 | 12,142 |

初回作成中に `nvidia-smi` で装置全体の使用率と使用メモリを約1.5秒間隔で12回採取した。使用率35〜44%、使用メモリ4,135〜4,159 MiB。他プロセスを含む途中の標本で、ピークや単体負荷は示さない。

再起動後の同じ索引で発話者3種の合成発言41件を5秒間隔の仮想時計で処理。各回の実時間の待機は200 ms。1発言だけの最初の窓は未成立、残り40回はすべて初期値0.90未満。新規推論41件、再利用延べ189件。本人への配送や推論は行わなかった。下表の単位は ms、95パーセンタイルは昇順38番目。

| 40照合 | 中央値 | 95パーセンタイル | 最大 |
|---|---:|---:|---:|
| 発言の差分推論と窓の構成 | 33.54 | 44.84 | 391.80 |
| CPU での全件照合と順位 | 14.00 | 15.34 | 16.67 |
| 観測から採否確定 | 49.14 | 60.37 | 430.28 |

長時間の参考値には [Wave 3 C の約297分の近似再生](wave-3-c.md)を用いた。2,561経験を対象に1,850照合、採否確定の中央値49.388 ms、95パーセンタイル129.186 ms、最大434.766 ms。実時間の約5時間にわたって今回の専用環境を連続稼働させた試験は未実施。先行測定は時刻を近似し、閾値0.6での発生時の版確認・原文取得を含む。今回の40照合とは入力も母集団も異なるので、速度差を導入の効果とは解釈できない。

## 再現と回帰

実機測定は他の負荷試験と重ねず、既存の置き場のロール ID を1個指定する。下記はこの端末のように準備済みのロールが1件のときの例。実行時は専用環境の既定設定を使用し、初回作成済みなら両方の起動で既存索引を再利用する。再現のために索引を消す必要はない。標準出力は集計値と HEAD 一致の確認だけ。生ログは残さず、今回の集計を上表に転記した。

```powershell
Set-Location apps/soul/agent
$roles = @(Get-ChildItem -LiteralPath memories -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName '.git') })
if ($roles.Count -ne 1) { throw '準備済みのロールを1件指定してください' }
node src/long-term-intuition/verify-local.mjs $roles[0].Name
```

軽量回帰は専用環境で Python 14件、Node 26件合格。Wave 2 の任意の実機試験1件は除外。追加・変更・削除、破損からの再生成、書込失敗後の再試行、版失効、ロール隔離、GPU 障害時の CPU 再試行、長い準備中の停止を合成日記や代役で確認した。現在の日記に故障や変更を加えていない。

```powershell
vendor/long-term-intuition/venv/Scripts/python.exe -I -B -W error -m unittest discover -s src/long-term-intuition -p 'test_*.py'
node --test src/long-term-intuition/runtime.test.mjs src/long-term-intuition/diary-index.test.mjs src/long-term-intuition/matcher.test.mjs src/mind/long-term-conversation.test.mjs
```
