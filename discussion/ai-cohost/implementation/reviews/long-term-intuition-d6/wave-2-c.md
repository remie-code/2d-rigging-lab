# D6 Wave 2 C　独立レビュー

初回合格。[計画](../../orchestration/long-term-intuition-d6.md)・[実装記録](../../waves/long-term-intuition-d6/wave-2-c.md)と比較用Python、再生、HTML、試験を照合。製品matcherを条件ごとに初期化し、共有なしでは窓ごとに改訂を分離する。単文段落の採否は旧コーパスと突合し、5発言の独立例はDTWに補填文を混ぜず発生集計から除外する。

実験の `live-replay/` で以下を再確認した。

- 同梱Pythonで `d6_prepare.main(False)` を実行。書き出しをメモリ内比較に置き換え、既存の d6-base.json と全内容が一致。窓数10,056・10,091、旧上位30件の全1,726地点と独立5例の順位が一致。
- `node d6-compare.mjs --baseline` で旧条件の通過265、発生182、近接重複9を再現。共有ありは順に265、175、2。
- `node --test d6-compare.test.mjs replay.test.mjs` は11件全合格。120秒・30秒の境界、別改訂、増減の絞り込みと本文のエスケープを確認。生成JSONとHTMLは `git check-ignore` で管理外を確認。

W2の残差分なし。GPU追加推論、全4条件の実データと実画面の確認はW3に残る。
