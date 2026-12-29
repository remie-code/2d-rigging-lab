# Wave 2 A　ロール別日記索引の独立レビュー

**判定は合格。ループ 2 / 2。** [計画](../../orchestration/long-term-intuition-live-wave-plan.md)・[計測](../../waves/long-term-intuition-live/wave-1-a.md)・[共通仕様](../../waves/long-term-intuition-live/wave-1-c.md)を基準に、[作業報告](../../waves/long-term-intuition-live/wave-2-a.md)と実装3ファイル、試験2ファイルを確認した。

## ループ1の指摘とループ2の再検証

[日記索引](../../../../../apps/soul/agent/src/long-term-intuition/diary_index.py) の `restore` で破損の種類によって再生成できなかった。合成した正常な NPZ の ZIP 中央ディレクトリ先頭（`PK\x01\x02`）から8バイト先または10バイト先で最下位ビットを反転した。前者で `RuntimeError`、後者で `NotImplementedError` が捕捉されず伝播した。破損ファイルが残り、再起動しても更新が失敗した。

ループ2でキャッシュ読込に限って `RuntimeError` とその派生例外を再生成対象にする修正を確認した。原本読込・推論・保存の例外処理には影響しない。独立にメモリ上で同じ破損を再現し、両方とも `rebuild`、正常なデータで `update`、CRC 破損で `rebuild` を確認した。追加の回帰試験でも各破損から2文を再生成し、索引を開き直して新規推論0文・再利用2文となった。要修正の指摘は解消した。

## 設計適合

- [Node 側](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.mjs) は置き場の準備を待ち、ロール・実パス・Git と固定した HEAD のファイル一覧を確認する。[記憶の置き場](../../../../../apps/soul/agent/src/memory/role-memory-places.mjs)と[既存の Git 部品](../../../../../apps/soul/agent/src/memory/memory-store.mjs)の契約に合う。更新・終了・ワーカー異常時に参照を無効化し、版確認では対象原本と HEAD を再検査する。
- [日記の決まり](../../../../../apps/soul/agent/src/memory/conventions-seed.md)の日付名と枝番を扱い、写真行、規約、目次を除外する。作業木と確定した blob の一致を確認して、日付・相対出典・行範囲と一節を復元する。文単位で更新し、置き場とロールでキャッシュを分離する。永続化は文のハッシュ・ベクトル・検査値のみ。既定の索引とモデルの場所は Git 除外対象だった。
- [ワーカー](../../../../../apps/soul/agent/src/long-term-intuition/ruri_worker.py)はローカルモデルを常駐させ、実験の固定資料に依存しない。自動選択時は GPU 推論の実行時エラーを受けて CPU で依頼全体を再試行する。起動失敗は定型の失敗応答に収め、診断に本文や未加工の例外を出さない。

## 試験適合と結果

- [Python 試験](../../../../../apps/soul/agent/src/long-term-intuition/test_diary_index.py) を指定の Python で `-B -W error` により再実行し、初回8/8件、修正後9/9件合格。追加・変更・削除・再起動、原文対応、ロール隔離、破損とモデル変更、失敗後の再試行、構築中の変更、通信、模擬 CPU 切替を確認した。
- [Node 試験](../../../../../apps/soul/agent/src/long-term-intuition/diary-index.test.mjs) を `SOUL_RURI_TEST=0` で再実行し、軽量2/2件合格。合成原本を使う実機1件は実装担当の記録を参照し、再実行していない。実日記の件数も再計測していない。

## 裁量と残件

段落を経験の単位とし、現時点では1経験1断片。開始行が変わると ID も変わる。複数断片の集約と繰り返し抑制は Wave 3 で検証する。実際の会話を準備失敗で待たせないこと、停止や場の変更を越えて旧版を配送しないことは Wave 4 の接続後に確認する。CPU 初期作成時間と配信時の負荷も未確認。
