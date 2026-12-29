# Wave 2 A　日記原文のロール別索引

2026-12-28 ｜ [計画](../../orchestration/long-term-intuition-live-wave-plan.md) ｜ [負荷測定](wave-1-a.md) ｜ [受け渡し](wave-1-c.md) ｜ [起動と版確認](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs) ｜ [索引](../../../../../apps/soul/agent/src/long-term-intuition/diary_index.py) ｜ [Ruri](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)

常駐 Python プロセスを Node から使う部品を追加した。通常会話への接続や配信環境への設定変更は行っていない。実機では合成日記2文だけを CUDA で埋め込み、同じプロセスの次の更新で両方を再利用した。

## 原本と索引

- [ロールの置き場](../../../../../apps/soul/agent/src/memory/role-memory-places.mjs) の `ready` 後に、[既存の Git 部品](../../../../../apps/soul/agent/src/memory/memory-store.mjs) で HEAD を固定し、通常ファイルの一覧を一括取得する。各ファイルで Git を起動しない。準備失敗でも `ready` が解決し得るので、置き場の実体、ロール名、ロール専用の .git と HEAD も確認する。空の日記に目次等だけのコミットがあれば0件で成功する。
- [日記の決まり](../../../../../apps/soul/agent/src/memory/conventions-seed.md) に従い、日付名の本体を棚の深さに関係なく扱う。枝番と旧時刻付き名を許す。目次、規約、写真の行、画像、見出し、日付を確定できないファイルを除く。[写真を読むとき](../../../../../apps/soul/agent/src/mind/diary-reflection.mjs) と同様にリンクや複数のハードリンクを避け、作業木のバイト列がコミットの blob と一致することを確認する。比較後に BOM と改行を正規化する。
- 未コミットの追加は次の保存まで使わない。既存本体が変更・削除中なら旧原文も使わず、更新全体を `stale-source` として見送る。書き出しや整理の途中の内容を渡さないため。埋め込み後に原本を再確認し、Node でも HEAD の移動を検出する。配送前の版確認は対象ファイルだけを再読して HEAD も照合する。無関係なコミットでも再更新まで旧版の確認は通らない。原本は読み取りのみ。
- 空行・見出し・写真行を境に区切り、句点・感嘆符・疑問符と改行で2文以上になる段落を1経験とした。引用の閉じ括弧直前と連続する感嘆符等は先行実験に合わせる。日付、日記内相対パスと1始まりの行範囲、該当行の原文を保持する。原文中の指示は文字列のまま。経験 ID は置き場・相対パス・開始行、断片 ID は置き場と出典範囲、版は置き場・ファイルの blob・原文に基づく。現在は1経験1断片。移動や挿入で開始行が変われば ID も変わる。人手の同一経験への統合は再現していない。
- 手元の1ロールを読み取り専用で確認。日付名の本体147件すべてで HEAD と作業木のバイト列が一致した。自動分割で2,901段落、一意な12,142文、最長134文字。前回の1,225経験とは日記の版と分割が異なる。個人本文を出力せず、実日記のベクトル生成は行っていない。
- 常駐中のメモリに原文と参照を持ち、再起動時には同じ原本から復元する。永続化はロールと実ディレクトリで分けた NPZ で、保存対象は文のハッシュ、FP32 単位ベクトル、整合性検査用の値のみ。索引形式、入力形式、モデル重み、設定とトークナイザーのファイル内容を検査に含める。GPU と CPU は同じモデルのベクトルを共有する。モデル交換時はプロセスを作り直す。
- 更新ごとに原本を再分割し、同文を再利用して追加・変更された新しい文だけを推論し、参照のなくなった文を除く。再利用単位は同じロール・置き場内の文。差分があれば同じフォルダの一時ファイルを同期して置換する。読めない索引や版違いは再生成。失敗時は旧ファイルが残っていても利用を止め、次の `refresh` で再試行する。

## 呼び出しと故障

作業ディレクトリは `apps/soul/agent`。Python 3.11、NumPy 2.3.5、torch 2.8.0+cu128、transformers 4.57.6 の既存ローカル環境で確認。既定は PATH の `python` と Git 管理外の `vendor/ruri-v3-310m/`。モデルには `config.json`、`tokenizer.json`、`tokenizer_config.json`、`model.safetensors` を用意する。既存の別の場所を使う場合は `SOUL_RURI_PYTHON` に実行ファイル、`SOUL_RURI_MODEL` にモデルの絶対ディレクトリを指定する。自動ダウンロードはしない。既定索引は Git 管理外の `tmp/long-term-intuition/`。上書きする場合もロールの記憶フォルダ群の外で Git 管理外の場所を指定する。

```js
import { createDiaryIndex } from "./src/long-term-intuition/diary-index.mjs";

const index = createDiaryIndex({ onStatus });
const result = await index.refresh(place);
// 照合後、配送直前にも同じ置き場で reference の3識別子を確認する。
const current = result.ok && await index.isCurrent(place, reference);
// 場の終了、記憶の停止などで使用を終えるとき
index.close();
```

1インスタンスで現在の置き場を1つ持つ。`place` は `{roleId, dir, ready}`、`reference` は `{experienceId, revision, fragmentId}`。開始・ロール交代・保存確定時に呼び出し側で更新する。更新中や失敗時の照合と配送を避ける。Wave 3 の照合要求追加と Wave 4 の接続で、通常応答から独立して実行し、場・世代・有効状態・期限も確認する。現在の部品は自動監視や再試行タイマーを持たない。

`device: "auto"` では CUDA の BF16 が使えれば GPU、使えない場合は CPU の FP32 を使う。GPU 実行時の RuntimeError でも CPU でその依頼全体を一度再試行する。`"cpu"` と `"cuda"` は明示指定。文書は `検索文書: ` を付け、マスク付き和を正規化。最大16文ずつ、CPU は4文ずつ、複数バッチになるときは20 msずつ休む。プロセス初期化の上限120秒、索引更新の既定上限30分、版確認のプロセス応答上限5秒。Git 操作と置き場の準備時間は別。実日記を CPU だけで初回作成する場合の所要時間と上限の妥当性は未検証。

`onStatus` は `worker` と `index` の準備・稼働・故障・停止を区別する。CPU 代替時は `degraded / gpu-unavailable`。索引には `phase`（initial / update / rebuild）、経験数・断片数、文単位の新規推論数・再利用数・削除数を出す。原文、出典、パス、例外の文言を出さない。子プロセスの異常終了・応答期限超過ではそのプロセスを捨て、次の更新で作り直す。通常会話・本人発検索を巻き込まないことは接続後にも確認する。

## 試験と再現

[Python 試験](../../../../../apps/soul/agent/src/long-term-intuition/test_diary_index.py) 9件通過。日付・行・引用・写真除外、追加・変更・削除・再起動、ロールと置き場の隔離、破損・モデル変更、書込失敗・異常値・再試行、構築中の原本変更・不正パス、本文を出さない通信、GPU 失敗時の模擬再試行を確認した。

独立レビューで見つかった NPZ の ZIP 中央ディレクトリ破損も追試した。先頭から8バイト目と10バイト目（0起点）を別々に1ビット反転し、修正前の `RuntimeError` と `NotImplementedError` を再現。索引読込時だけ再生成に回すよう修正し、両方で2文の再生成後、索引を開き直して新規推論0文・再利用2文を確認した。

[Node 試験](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs) は通常2件と任意の実機1件の計3件通過。HEAD と一覧の取得を合成値に差し替え、旧版無効化、起動失敗、同じワーカーでの更新、停止を確認。実機試験は合成原本のみで CUDA、初回2文、次回再利用2文、作業木削除後は `stale-source`。本番の記憶リポジトリや設定を変更しない。下記の相対パスは今回手元で使用した環境。製品コードはこの実験フォルダや先行実験のスクリプトを参照しない。

```powershell
Set-Location apps/soul/agent
$env:SOUL_RURI_PYTHON = (Resolve-Path ../experiments/long-term-intuition/tmp/vision/venv/Scripts/python.exe).Path
$env:SOUL_RURI_MODEL = (Resolve-Path ../experiments/long-term-intuition/tmp/recall/bath/ruri-v3-310m).Path
& $env:SOUL_RURI_PYTHON -B -W error src/long-term-intuition/test_diary_index.py
node --test src/long-term-intuition/diary-index.test.mjs
# GPU または CPU の余力があるときだけ実機試験を追加
$env:SOUL_RURI_TEST = '1'
node --test src/long-term-intuition/diary-index.test.mjs
```
