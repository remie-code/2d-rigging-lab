# 経験による慣れ Wave 1　2秒の経験と過去の照合

[計画](../../orchestration/visual-habituation-wave-plan.md) ／ [合意した体験](../../../cognition/visual-intuition-experience.md) ／ [APIと初期値、実例の過去上位5件](../../../../../apps/soul/experiments/visual-intuition/EXPERIENCE.md) ／ [独立レビュー](../../reviews/visual-habituation/wave-1-review.md)

**獣の司祭戦では1:02:18.0から2秒間の区画反応16件が、一つの経験として1:02:20.0に確定した。** しきい値3の5分版では、代表は1:02:18.6のO2、強度＋5.2514。最も近い過去は1:01:59.8、類似度0.228783で、初期境界0.50に届かなかった。映像上の意味や本人が気になった対象を識別する処理は含めていない。

## Wave 2 に渡す契約

- Gnome A が `apps/soul/experiments/visual-intuition/experience.mjs` を追加。ブラウザとNodeの両方で `buildExperiences(analysis, threshold, { untilTick, onLookup })` を利用できる。返り値は `{threshold, events, experiences, pending}`。録画をまたがず、検出しきい値を変えたら先頭から作り直す。既存の5分版の分析値は変更しない。
- 1枚100 ms。最初の候補をsとして区間 [s, s+20) で固定し、s+20で判定可能になる。経験の再生基準は `startTick`、確定は `confirmedTick`。元候補のうち絶対値最大の `peak` と `strength` を保持する。同じ強度なら時刻が早い順、区画番号の小さい順。
- 比較に使うのは [s−10, s+20) の30枚。相対時刻・区画・符号ごとに小さい方の絶対強度を共有分とし、合計を2倍して両者の絶対強度の総和で割る。0同士は加点しない。初期境界0.50は総強度が等しい場合の半分の重なりを想定し、実例を見る前に選んだ。
- `matches` は登録前の正の一致を類似度順で最大5件返す。各要素は `{index, startTick, similarity}`。境界未満も表示できる。30枚中に履歴不足・欠落があれば `comparable: false` の確定経験として残し、照合も登録も省く。終端までに2秒経過しなければ `pending` のまま。分類・減衰・画面は次のWaveで扱う。

## 確認

検出しきい値3.0での結果。元候補はすべて一度だけ確定済みか保留に含まれる。

| 録画 | 元候補 | 確定経験 | 照合可能 | 未確定 |
|---|---:|---:|---:|---:|
| アークナイツ | 620 | 98 | 97 | 1 |
| エルデンリング | 1,094 | 124 | 123 | 0 |
| エンドフィールド | 116 | 33 | 33 | 0 |

`node --test experience.test.mjs detector.test.mjs` は合成8件を含む17件に合格。`node verify-experience.mjs` で3本の割り当てと過去の順位を確認した。Review-Sylph は3本としきい値1・3・10・16の各組み合わせで全過去ペアを別計算し、順位と時刻の一致を確認した。打ち切り時点までの確定済み結果が未来で変わらないことも確認した。
