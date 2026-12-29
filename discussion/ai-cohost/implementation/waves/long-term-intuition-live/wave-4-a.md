# Wave 4 A　場の開始・停止とローカルの照合処理

2026-12-28 ｜ [計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [日記索引](wave-2-a.md) ｜ [照合と発生](wave-3-a.md) ｜ [閾値の比較](wave-3-c.md)

[実行管理](../../../../../apps/soul/agent/src/long-term-intuition/runtime.mjs) が、[会話の購読](../../../../../apps/soul/agent/src/mind/long-term-conversation.mjs)、[索引とワーカーの制御](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs)、[発生制御](../../../../../apps/soul/agent/src/long-term-intuition/matcher.mjs)を同じ場・ロール・世代で束ねる。場との接続は C、本人の推論への受領は B が担当する。A はこの波では実機の設定を変えていない。

## 接続と失効

- `createLongTermRuntime({onDiagnostic, now, ...indexOptions})` の `start({place, buffer, venue, roleId, generation, threshold, isActive, onOccurrence})` は同期で戻る。別のマイクロタスクでロールの置き場と日記索引を準備し、成功後に確定した会話を購読する。準備前の発言や更新中の発言は後から再生しない。通常応答で準備や照合の完了を待たない。初期設定は C の0.90を使い、旧比較の試験は0.6を明示した。
- 平常時には30秒おきにロールの置き場と HEAD を確認し、未変更なら原本の走査・再推論を行わない。変更時には同じ常駐プロセスで差分更新し、発生の慣れと間隔の履歴を保つ。更新中の重複起動はない。取得時に対象ファイルと HEAD を再確認するので、監視間隔内の変更・削除でも旧原文の取得を止められる。
- 発生を `Object.freeze` し、発行したオブジェクトを弱参照の集合で管理する。受け渡し時に複製しない。`isActive(occurrence)` は同じ発行物・場・世代・ロール・稼働状態と呼び出し側の有効条件を同期確認する。`await isCurrent(occurrence)` はさらに対象ファイル、版、HEAD を非同期確認し、完了時にも再確認する。失敗した発行物は失効する。同期判定だけでは、まだ検出されていないファイル変更は分からない。
- 更新開始時・故障時に全発行物を失効させる。前の状態で開始した照合・一節取得の遅着結果も捨てる。故障後の再試行は5、10、20、40、80、160秒、以降300秒間隔。成功すれば初期の間隔に戻す。置き場がない場合も会話へ例外を返さない。場の管理側が有効な置き場を得たら改めて `start` する。
- 同じロール・同じ置き場での直接の `start` 交代は、準備済みのワーカーを再利用して索引を再確認し、前の会話窓と発生履歴は破棄する。ロール・置き場の変更、準備中の交代では古いワーカーを終了する。`stop()` は購読と監視を解除し、準備中も含めてワーカーを停止する。再開時はディスクの索引を利用する。`close()` 後は再開しない。Windows で仮想環境の起動プロセスが先に消えた場合にも、[Python 側](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)で標準入力の終了を検出し、次のバッチに進まない。

## 普段の起動向けの導入手順

作業ディレクトリは `apps/soul/agent`。この波では次の設定例を実行していない。後続の反映時に、既にあるローカルの Python と Ruri をアプリ専用の `vendor/long-term-intuition/local.json` から参照する。ユーザー全体の環境変数、外部取得やモデルの複製は不要。どちらかを移動したときは設定も更新する。

各項目を個別に、明示オプション `python` / `modelDir`、起動環境の `SOUL_RURI_PYTHON` / `SOUL_RURI_MODEL`、専用 JSON、既定の PATH 上の `python` / `vendor/ruri-v3-310m` の順に解決する。専用 JSON はこの2キーだけを許し、ローカルの絶対パスを指定する。引数やシェルコマンドは指定できない。設定が壊れていれば本文やパスを診断に出さず準備失敗を通知する。次の起動試行で設定を読み直す。

以下は今回のローカル配置を使う例。製品コードには実験フォルダへの固定参照を置いていない。既存の専用設定があれば自動で上書きしない。

```powershell
$config = 'vendor/long-term-intuition/local.json'
if (Test-Path -LiteralPath $config) { throw '既存の専用設定を確認してください' }
git check-ignore -- $config
if ($LASTEXITCODE -ne 0) { throw 'Git 管理外の配置を確認してください' }
$pythonPath = (Resolve-Path -LiteralPath ../experiments/long-term-intuition/tmp/vision/venv/Scripts/python.exe -ErrorAction Stop).Path
$modelPath = (Resolve-Path -LiteralPath ../experiments/long-term-intuition/tmp/recall/bath/ruri-v3-310m -ErrorAction Stop).Path
New-Item -ItemType Directory -Force -Path vendor/long-term-intuition | Out-Null
@{ python = $pythonPath; modelDir = $modelPath } | ConvertTo-Json | Out-File -Encoding utf8 -NoClobber -FilePath $config
```

ユーザー本人がすでに使用している場を止めず、以後の通常の起動で確認する。実機でのモデル読込、全量の初期作成、通常応答とゲームとの競合、長い連続処理は反映・通し試験の担当へ残す。

## 合成試験

[実行管理](../../../../../apps/soul/agent/src/long-term-intuition/runtime.test.mjs)、[索引と設定](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs)、[照合](../../../../../apps/soul/agent/src/long-term-intuition/matcher.test.mjs)、B の会話観測で Node 26件合格、任意の実機1件は除外。実バッファに合成発言を積み、準備と故障回復は代役の索引と模擬時計で検証した。更新・停止・場交代の途中に返った旧結果の破棄、同じ場での慣れの維持、準備中の交代、再試行の間引き、設定の優先順・不正値を確認した。Python は [入力終了後に次の推論へ進まない試験](../../../../../apps/soul/agent/src/long-term-intuition/test_diary_index.py)を含む14件合格。実際の長時間処理中にワーカーを終了する試験は行っていない。

```powershell
Set-Location apps/soul/agent
../experiments/long-term-intuition/tmp/vision/venv/Scripts/python.exe -B -W error -m unittest discover -s src/long-term-intuition -p 'test_*.py'
node --test src/long-term-intuition/runtime.test.mjs src/long-term-intuition/diary-index.test.mjs src/long-term-intuition/matcher.test.mjs src/mind/long-term-conversation.test.mjs
```
