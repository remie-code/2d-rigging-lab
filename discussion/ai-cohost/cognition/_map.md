# チャッピーの認知と自発的な思考

- [声から来る短期的直観](auditory-intuition.md)　2027-01-02。いつもの声から外れた瞬間、目との合流、本人に渡すもの、30秒の意味。咳の扱いは案、ゲーム音は未着手。製品未実装。
- [長期的直観の試用条件](long-term-intuition-live.md#2026-12-29-試用条件の更新)　D6・8発言・0.70。意味づけは本人に委ねる。
- [過去の経験がふと浮かぶ](long-term-intuition-live.md)　発生ごとに推論機会。普段も黙って読み返せる。頻度は実測へ。
- [長期的直観](long-term-intuition.md)　12月28日。[録画実験の結果](../implementation/waves/long-term-intuition/wave-5-c.md)を見て、[経験の流れと想起の手掛かり](recall-cues.md)の比較へ。

- [中期・長期の直観](medium-term-intuition.md)　12月26〜27日の対話と[先行研究](../research/intuition-2026-12/_map.md)。中期の追加実装と集中の制御は保留。長期の前に[振り返りと絵日記](../memory/reflection-and-photo-diary.md)へ。

- [白銀の城で使った後の判断](visual-intuition-live.md#白銀の城で使った後の判断)　設定を維持。黙って見た経験が後の会話に役立つかを引き続き見る。

- [黙っている間にも世界を見る](visual-intuition-live.md)　配信とDiscordでの思考・沈黙と、60〜90分の慣れの回復。

[共演配信の地図](../_map.md) ／ 2026-12-22。[短期記憶の実装と独立検証](../implementation/waves/cohost-short-term-memory/wave-4-completion.md)後、配信者は昨日の話が自然に続くことを確認。[3本の実測](../experiments/visual-intuition.md)を見返し、[経験による慣れ](visual-intuition-experience.md)を[4段階の検出しきい値で比較した](../experiments/visual-habituation.md)。

| 読む順 | 内容 | 状態 |
|---|---|---|
| [1. 一緒に過ごす体験](experience.md) | 発端、二人の言葉、記憶の主体、何を見届けたいか | 価値観と会話の記録 |
| [2. 記憶と注意](memory-and-attention.md) | 意味記憶・絵日記・直感・必要なときの想起 | 仮説と未決事項 |
| [3. 思考と表現](thought-and-expression.md) | 思考の開始と継続、応答・独り言・仕草、二つのセッション構成 | 両方式を比較したい |
| [4. 先行研究](research-2026-12-20.md) | 人での観測、映像・音の実装、会話エージェントの実験と適用限界 | Sylph 3系統の調査を統合 |
| [5. 場をまたぐ短期記憶](conversation-continuity.md) | 昼から夜への伝言、本人が写真を見直す意味、運用と優先順位 | ロール単位。方式Cを実装 |
| [6. 引き継ぎの実験](../experiments/conversation-continuity-2026-12-20.md) | APIの制約・画像除去・圧縮項目の有無・容量 | 3区間で確認。長期は未検証 |

[実装計画](../implementation/orchestration/cohost-short-term-memory-wave-plan.md)を起動。保存失敗時には前の正常な記録を守り、復元時点を本人にも伝える。

## 視覚から考え始める

**録画での判断**　[実配信で試す初期値と二人の評価](visual-intuition-experience.md#実配信で試す初期値)。16・0.38・0.7を支持。[録画実験計画](../implementation/orchestration/visual-habituation-wave-plan.md)。

[二人で黙っている時間と直感](visual-intuition.md) ／ [風車の停止と慣れの研究](../research/visual-habituation-2026-12.md) ／ [Bの録画実験と進捗](../implementation/orchestration/visual-intuition-wave-plan.md)。

## 次に議論するなら

- 次の場で自然に話が続くか。今の好みと以前の好みを区別できるかも見る。

- 何も考えていないところから、本人の経験によって「今ちょっと見てみよう」が起きるか。既存の日記だけで試せる部分と、画像を保存して初めて試せる部分を分ける。
- 考え事の途中で話しかけたとき、何を共有できれば同じ一人だと感じるか。追加の待ち時間と、その後の会話を一緒に見る。
- [現行の記憶・整理・Recall](../memory/_map.md)、[身体の連続性](../architecture/contextual-neutral-motion.md)、[音声入力の遅延実測](../experiments/audio-latency-2026-12/README.md) は各資料を参照。ここでの提案を現行仕様として扱わない。
