# 経験の流れと想起の手掛かりを比べる　6 Wave

2026-12-28。experiment/chappy-long-term-intuition 上の[前回の試作](long-term-intuition-wave-plan.md)を継続。基点5fbdddafに未コミットの試作があるため、既存のファイルと生成物を保存する。[読み合わせ](../../cognition/recall-cues.md)・[先行研究](../../research/intuition-2026-12/_map.md)。

## 目的と境界

同じ今から違う過去が浮かぶか。過去BとCの補完、現在ⅡとⅢで本人の一言が加わる効果を中心に、予想外の連想や見送りも二人で見られるようにする。正解率や特定例への適合を目標にしない。

apps/soul/experiments/long-term-intuition 内に独立した第2回を追加。第1回の69発言・二時点の結果は再現可能に保つ。日記は読み取りのみ。原文・生成索引・転写・映像はGit外のローカル。外部公開しない。現在側の生成LLM、Cockpit接続、本番の記憶変更、別件の変更は対象外。

## 体制と証拠

Undineが依存と各波の判定を保持。Astra High想定。Orch-Sylph Aは過去、Bは現在、Cは共通形式・照合・体験。各担当は別のGnomeに実装・試験、Review-Sylphに独立検証を委譲し修正を追う。証拠は implementation/waves/recall-cues/ と implementation/reviews/recall-cues/ に wave-N-a.md 等。共通形式の合意後、資料と現在側は独立に並行し、GPU測定と画面統合は集約する。

## 進め方と判定

1. **資料復元**。Cが共通形式、Aが各配信の前日末の版と出典を固定、Bが発声42件を元録画・時刻と照合。採用・保留・欠落、重なり、末尾越えを記録し、完了が確認できた文だけを以後の入力にする。実験開始からのミリ秒に統一。既存の69発言を共通の比較点とし、補完は識別可能に残す。「マジで」だけに依存しない。
2. **過去の加工**。Aが原文A、出来事・認識・気持ちの順序B、将来の状況C、仮想会話例Dを作る。Astraに渡すのは過去資料のみ。実験刺激や期待解を渡さない。少数例で出典・感情の捏造・複数の流れ・具体性を点検後、対象全体へ展開。仮説と原文を分け、元の経験に戻れること。
3. **現在の表現**。1の後、2と並行してBがⅠ最新の一言、Ⅱ配信者の流れ、Ⅲ二人の流れ、Ⅳ二人と画面変化を生成。順序・話者・間隔・欠測を扱い、未来の発言やフレームを替えても過去の入力が変わらないこと。Cは比較準備。
4. **照合**。2と3の合格後、CがE（BとCの併用）を加え全20条件を計算。A・Bが寄与と時刻を確認。候補数を揃え、同一経験は重複加点しない。スコアの尺度差、Bだけ・Cだけ・共通・Eでの順位変化、ⅡとⅢの差、偏りと見送りを記録。発生制御の前後を区別する。
5. **比較画面**。Cが任意の二条件を同じ映像・同じ時刻で同期。何が入力され、どの手掛かりに一致したか、抽出内容から日記原文の前後へ必要時に辿れる。長文や切替で位置を崩さず、実ブラウザで検証。
6. **総合実験**。3本各5分を通し、Cが比較例と再生手順、Bが前処理とオンライン相当の負荷、Aが抽出品質を報告。明瞭な例、難例、変化なし、意外な連想を含める。ローカル画面を二人で見られる状態にして体験判断は別に残す。

## 進捗

- Wave 2 合格。[125本文の加工](../waves/recall-cues/wave-2-a.md)・[レビュー](../reviews/recall-cues/wave-2-a.md)。匿名の3本文で47経験から25経験へ再整理。内面や動作の推測を修正し、一戦の立て直しから勝利を一つに戻した。全版の出典を検査し、意味の妥当性は標本を点検した。
- Wave 3 合格。[現在の4入力](../waves/recall-cues/wave-3-b.md)と[比較準備](../waves/recall-cues/wave-3-c.md)。30秒でⅡとⅢの入力差は23点、ⅠとⅡは一言だけの8点で同一。未来差し替え試験済み。[B再レビュー](../reviews/recall-cues/wave-3-b.md)・[Cレビュー](../reviews/recall-cues/wave-3-c.md)。

- Wave 1 合格。[前日版](../waves/recall-cues/wave-1-a.md)延べ358出典・125種類、[発声](../waves/recall-cues/wave-1-b.md)42件から10件採用（5件は部分）、31件保留、1件欠落。[共通形式](../waves/recall-cues/wave-1-c.md)で69点を照合。134は「マジで」より前に使用可能。独立レビュー [A](../reviews/recall-cues/wave-1-a.md)・[B](../reviews/recall-cues/wave-1-b.md)・[C](../reviews/recall-cues/wave-1-c.md)。
- Wave 4 合格。[出典照合](../waves/recall-cues/wave-4-a.md)・[時間と入力の寄与](../waves/recall-cues/wave-4-b.md)・[20条件の計算](../waves/recall-cues/wave-4-c.md)。BとCの首位一致0/276、双方の上位5外からEの首位になったのは77/276。既定ではAとBは全見送り。独立レビュー [A](../reviews/recall-cues/wave-4-a.md)・[B](../reviews/recall-cues/wave-4-b.md)・[C](../reviews/recall-cues/wave-4-c.md)。
- Wave 5 合格。[比較画面](http://127.0.0.1:43782/)・[操作と検証](../waves/recall-cues/wave-5-c.md)・[レビュー](../reviews/recall-cues/wave-5-c.md)。第1回の画面とは別ポート。
- Wave 6 合格。[頻出日記](../waves/recall-cues/wave-6-a.md)・[処理時間](../waves/recall-cues/wave-6-b.md)・[見どころ7例と再生手順](../waves/recall-cues/wave-6-c.md)。4倍速で全69点を確認。独立レビュー [A](../reviews/recall-cues/wave-6-a.md)・[B](../reviews/recall-cues/wave-6-b.md)・[C](../reviews/recall-cues/wave-6-c.md)。次は二人の読み合わせ。順位変化と本人にとっての自然さは別に評価する。
