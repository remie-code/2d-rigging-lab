# D6 Wave 2 C　比較再生と閲覧

[計画](../../orchestration/long-term-intuition-d6.md)・[旧基準](wave-1-c.md)。実験の `live-replay/` に `d6_prepare.py`、`d6-compare.mjs`、`d6-view.html`、`d6-compare.test.mjs` を追加。既存 `replay.test.mjs` では2件の模擬入力を8発言以上と改訂・文位置付きの候補に更新した。

## CPU検証

```powershell
Set-Location apps/soul/experiments/long-term-intuition/live-replay
& ../../../agent/vendor/long-term-intuition/venv/Scripts/python.exe -B -u d6_prepare.py
node d6-compare.mjs --baseline
node --test d6-compare.test.mjs replay.test.mjs
```

- 12月23日夜までのローカル複製に製品の段落分割を適用。134日記、単文を除く2,561段落が旧本文・順序と一致。単文なし10,056窓、あり10,091窓。旧ベクトルから再計算した全1,726地点の上位30件は順位一致、標準化値は絶対差 1e-10 以内。先行実験に合わせ NumPy を推論器のスレッド設定前に読み込む。逆順では51,780枠中5枠の順位が変わった。
- 製品 matcher に保存値から再計算した候補を渡し、条件ごとに初期化。共有なしは窓IDを仮の改訂にして同じIDだけ慣れる。単文なしで共有なしの全地点の理由・首位・合成値と独立5例の得点・対象順位が旧基準と一致。通過265・発生182、共有ありは265・175。過去30秒以内の発生首位と1文以上重なる発生は9・2件。
- 試験11件合格。120秒と重複30秒の境界、別ファイル、慣れ、短い対照例、模擬DOMで増減絞り込みと本文の安全な表示、既存再生を確認。5発言はその5発言でDTWを計算し、合成だけを測るため模擬索引に固定順位を渡す。発生扱いにしない。

## Wave 3 の実行条件

同じ場所で上の Python に `--cuda` を付け、次に `node d6-compare.mjs` を実行する。既存ベクトルを共用し不足する日記文と前置きだけローカルで推論する。各例に異なる3通りの前置きを用意。4条件の時系列、発生の増減、重複と該当箇所、独立例を `../tmp/span/d6-comparison.html` で比較する。本文は照合に採用した文を連結したもの。中間JSON・HTMLは git check-ignore で管理外を確認。W2でGPU実行・実データの画面確認は行っていない。
