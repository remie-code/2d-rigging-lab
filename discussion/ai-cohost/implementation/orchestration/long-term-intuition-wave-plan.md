# 長期的直観の録画実験　5 Wave

2026-12-28 ／ experiment/chappy-long-term-intuition ／ master 5fbdddaf

[読み合わせと合意](../../cognition/long-term-intuition.md)・[前日の議論](../../cognition/medium-term-intuition.md)・[日記調査](../../research/intuition-2026-12/diary-material.md)を参照。二人が同じ録画を見ながら、何がいつ気になり得たか、一節で思い出せそうか、考える時間があるかを評価する。正答率や発話件数の目標は置かない。

## 分担と制約

Undineが合意・依存・判定を保持。Orch-Sylph Aは記憶、Bは知覚と照合、Cは発生制御と体験。各組のGnomeが実装・試験、別のReview-Sylphが独立検証し、各波で記録。全階層Astra High想定。独立に進められる準備は並行、GPU計測は直列。証拠は implementation/waves/long-term-intuition/ と reviews/long-term-intuition/ の wave-N-a.md 等に分担。判定後に次へ。

apps/soul/experiments/long-term-intuition/ 内の独立試作。日記Gitは読み取りのみ。原文・録画・生成索引はGit対象外のローカルに置く。外部へ原文や録画を公開しない。Cockpit・本人の推論・中期的直観・集中制御・写真同士の比較・専用の興味管理・別件の作業は対象外。

## 各波の判定

1. **A・B並行で資料を揃える**。Bはアークナイツ5:00、ELDEN RING 1:01:50、エンドフィールド11:40から各5分。実配信日を根拠付きでAに渡す。映像と配信者の発言を同期し、本人の声・コメント・画面外の配信要素の混入と時間ずれを検査。Aは各配信前日末とさらに一か月前のGit版から出典と前後を辿れる本文を構築。取得できない時点は明示。後日の追記や未来の刺激を混ぜない。共通の時刻・資料形式を決める。
2. **A・Bで成立性を比較**。Aは一瞬、連続した出来事、一戦など異なる幅と同じ経験の再話を扱う。事前処理でLLM利用可。Bは語の一致、意味、画面と日本語本文、画面＋発言を比較する。視覚とOCRを区別し、各方式の実例・限界・時間・資源を報告。成立しない方式を成功扱いせず次波に使う範囲を判断。
3. **Cが制御を担当、Aが寄与、Bが計算を支援**。最強一件と複数経験の重なり、同一経験の重複、慣れと回復、感度、発生間隔を比較。調整ごとに重い解析を繰り返さず、寄与した経験、見送り理由、時系列を再現できること。
4. **Cが画面を統合**。映像・発言、二時点の同期タイムライン、反応と見送り、方式・粒度・設定変更、本人に届く一節と出典・前後、頻度と密集、時間を確認できる。長文や設定変更で操作位置が動かないようにし、実際のブラウザで操作を確認。
5. **Cが総合検証、Bが性能測定、Aは必要時**。全3本を通し、変化と共通点、密集、慣れ、負荷、記憶増加の見通し、再現手順と制約を記録。事前処理とオンライン相当の時間を区別。二人で見られるローカル画面を用意する。二人の体験判断は別に残す。

## 進捗

- Wave 1 合格。[日記の6版](../waves/long-term-intuition/wave-1-a.md)・[映像と部分転写](../waves/long-term-intuition/wave-1-b.md)。9,000枚と採用69発言。未採用区間を沈黙と解釈しない。
- Wave 2 合格。[経験の幅と出典](../waves/long-term-intuition/wave-2-a.md)・[照合4方式](../waves/long-term-intuition/wave-2-b.md)。発言の意味を主軸に、語、画像、複合も比較に残す。画像だけで同じ文章が上位に偏ること、標準化の基準で首位が変わることに留意。
- Wave 3 合格。[経験の寄与](../waves/long-term-intuition/wave-3-a.md)・[二時点の読込](../waves/long-term-intuition/wave-3-b.md)・[採否の比較](../waves/long-term-intuition/wave-3-c.md)。意味×一瞬×複数の共通基準では旧21、前日35。旧だけで採用した3件は前日側で直前の採用から10秒未満。
- Wave 4 合格。[比較画面と操作検証](../waves/long-term-intuition/wave-4-c.md)。先頭の判定へ戻った際の操作表示を修正し再確認。
- Wave 5 合格。[測定条件と負荷](../waves/long-term-intuition/wave-5-b.md)・[総合実験と見比べる場面](../waves/long-term-intuition/wave-5-c.md)・[起動と操作](../../../../apps/soul/experiments/long-term-intuition/README.md)。3本の部分転写69発言、二時点138判定をChromeで確認。二人の体験評価はこれから。
