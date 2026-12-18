# Phase 5 の隔離試験

W3 は `node --test experiments/player-stage-phase5/runtime/runtime.test.mjs` のみ。合成設定を `apps/runtime-player/local/Phase5/runtime/<UUID>/` に作る。アプリ起動、接続、CIM 照会は行わない。

W4 の実測は Windows x64・Node 24・PowerShell 7 で GPU を占有できるときに直列で実行する。[Phase 4 の記録](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w2-c.md)の probe と旧 inspection を固定する。候補には A が検証した隔離版の識別子と台帳ハッシュを渡す。通常設定を開かず、過去の資料で確認した非標準ポートがあれば `$exclude` にカンマ区切りで追加する。除外対象の確認が取れなければ実行を見送る。

```powershell
$runner = 'experiments/player-stage-phase5/runtime/run.mjs'
$probe = '8abf9efe-cfa3-49eb-b2ea-d90dd3569041'
$probeSha = 'b5ad286a45e6cb00decb880f5969c7882b290888cea82df56533583420c0a603'
$exclude = '--exclude=17308,17309,17310,49983,13127,13128'
node $runner --run $inspection $manifestSha $probe $probeSha $exclude
```

`--run` は Phase 4 と同じ背景抑制解除付きの二人同時試験。引数を `--minimized` に変えると通常の背景抑制で両小窓を最小化し、`--replay` で録測を再生する。旧版は次の録測比較だけに使用する。

```powershell
node $runner --legacy-replay 239d53a8-26f8-406c-b5e6-018f2ab05546 7df312b5d79add69e15e97b6cf33150bf50fd670070297feda5fab519ae41833 $probe $probeSha $exclude
```

`--obs` は独立試行。隔離受信機の前後の画像が全画素一致した場合のみ Python の受信結果と照合する。動きが残ると判定できない。OBS 本体の起動、通常名での受信は行わない。

W5の限定試験では `--obs` の末尾に `--standard-senders` を付ける。[固定した両版](sender-probe.mjs)から新規試行の `sender-probe/` に複製し、通常版の送信ヘルパーと StageSpout.dll の2点だけを使う。起動前・受信機開始前・終了後に[読み取り専用の確認](sender-idle.ps1)を行う。標準名簿への登録・解除はSDKが試験専用名で行う。通常の送信名やOBS本体は使わない。完走ログに `standardSenders` と `mappingsReleased` を記録する。

候補の初回起動を追加で確認するときだけ、`--replay` の末尾に `--first-only` を付ける。初回の2D・3D・2D復帰と解放・保存照合を終えると `complete` に `firstOnly: true` を記録する。再起動を含む通常の比較集計からは除外する。

各試行で二役の専用スロットと接続情報を新規生成する。試験設定、トークン、録測や画像はローカル専用。観測ログに URL、トークン、モデルパス、生の例外を出さない。`observation.jsonl` の末尾が `complete` かつ終了コード 0 の場合のみ完走。失敗時は所有プロセスとロックの解放を確認してから新しい試行を始める。
