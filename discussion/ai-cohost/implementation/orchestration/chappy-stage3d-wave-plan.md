# チャッピーの3D自律演技 実装計画

2027-01-01 合意。master 06812453 から feature/chappy-stage3d-autonomous。根拠は[制作・運用の合意](../../architecture/stage3d-neutral-gaze.md)、[試作の所在](../../experiments/stage3d-neutral-gaze.md)、[方式C](../../architecture/stage3d-motion-continuity.md)、[移行試験](../../experiments/stage3d-motion-continuity.md)。

## 目的と判断

いつものCockpit・OBSでチャッピーが3Dでも話し、聞き、ゲームを眺める。2Dで可能な身体表現を一通り扱い、今後の演技やモデル更新も容易にする。事実の棚卸しと本人判断を完了。抽象化で試作の表現が失われるリスクが高いため、代表演技を製品経路で比較してから拡大する。

**W3終了で必ず停止。** 旧試作と製品の比較映像を本人に提示し、明示的な承認までW4以降の実装・全数移植を開始しない。W2は試せる状態を報告し、返答を待たず継続可。W4・5は映像を提示し、独立した作業は継続可。W8は実運用の本人確認を区別する。

## 棚卸し時点の前提

- 2Dの文単位判定は身体あり・ElevenLabsの経路。配信とDiscordで既存の会話・音声処理を守る。44 performanceId、52 clipId、注視先込み63組を区別する。発話世代・文・begin/play/end/cancel、母音と開度の時系列、待機文脈の意味を維持する。
- 3Dの選択・接続はトラッキングに依存し、自律側の入力とタイマーは2D依存。親が入力と出力の寿命を管理し、Unityが3Dの身体を解く。既存2D、Remieの顔・手入力と揺れを保護。
- 登録名33 Liteの実体は35-lite。登録先は19役、制作側は22役。feature/stage3d-expressions の b11eb3da を確認し、Startled、WrySmile、MouthFlat と既存モデルの両立を図る。登録先の設定だけ先に差し替えない。
- 48本は共通データ、苦笑4本は個別コード。短期的直観の100ms・16×9の観測から思考前に分岐できる見込み。比較試作で使った値は固定仕様ではない。

## 実施順と完了条件

前Waveの実装・独立レビュー・依存の整合を確認して次へ進む。主担当を先に記載。

| Wave | 担当 | 作業と検証 |
|---|---|---|
| W0 | A・D、B・C | 制作原本、移行、待機、視線、比較の再現手順を保全。全IDの対応、追加表情、モデル調整、親・Unity・Cockpitの契約、データ形式と互換性を確定。tmpを失っても追えること。巨大な中間画像や私的モデル・録画・認証情報はリポジトリに含めない |
| W1 | A・B、C・E | 身体別能力と共通カタログ、自律とトラッキングの入力境界、3D形式と追加表情。片側のみ・両対応・後付けの候補、旧2D・既存3D読込を検証 |
| W2 | A・B、C・E | 自律3D選択、親からUnityへの入力、Cockpit発話・中断、母音と開度、口角、瞬き、基本待機、揺れ、OBS出力。会話経路から3Dが実際に動く証拠を採る。実機と模擬を区別 |
| W3 | B・D、A・E | 振り向き、考え込み、E3の笑い、驚き、苦笑、前傾の6本。製品再生機構と比較制作環境で、部位別の引き継ぎ、接触と解放、足の接地、余韻、口形合成、途中割り込みを検証。特に考え込み→E3を旧試作と同期比較。配信画角・側面・全身を提示し本人確認を待つ |
| W4 | B・C・D、A | 2D全待機文脈を3Dで制作。映画館版3姿勢、ランダムな仕草、呼吸なし。2D・3Dで視線連動と短期思考の独立、注視競合、対象消失、単独待機を確認。3作品比較と数分の連続映像 |
| W5 | D、B・E | 全52本と63組の対応、専用コード不要のデータ化、製品と試作の比較。似た感情は同じ担当で扱う |
| W6 | A・C、B・E | 会話を維持した切替、候補更新、視線設定と永続化、OBS維持、窓消失・通信断・Unity再起動時の復帰 |
| W7 | D | 手を振る例で3D限定→同IDの2D検証資産を後付け。新規待機姿勢と仕草も再ビルド不要を実証。可能ならRemie v1.8で体格差を検証。演技、接触、調整、追加、撮影の制作規約を残す |
| W8 | E | 配信・Discord、既存2D、Remie顔・手入力、OBS、両者3D同時負荷、長時間と障害復帰を検証。実機の本人判断と残件を記す |

## オーケストレーション

Undineが依存、設計判断、品質と本人確認を管理。AはPlayer基盤とモデル管理、BはUnity・身体表現・IK、CはCockpit・選択・視覚、Dは演技制作と検証環境、Eは統合・回帰。独立した領域だけ並行し、共有ファイルの担当を一本化。Unityプロジェクト・ビルド・GPU撮影は直列。無関係な作業を変更しない。

全階層 GPT-6.3 Astra。W0〜6のOrch-SylphとReview-Sylphはhigh。Gnomeは中核設計・身体・制作はhigh、通常実装はmedium。各Orchは実装をGnome、独立確認を別のReview-Sylphへ委譲。wait_agentで完了を待ち、タイムアウトで打ち切らない。修正再審査は最大5回。判断の漏れ・収束しない差分は上申。各担当は implementation/{waves,reviews}/chappy-stage3d/wave-N-{a,b,c,d,e}.md に条件、変更、検証結果、未確認点を簡潔に残す。

### W7以降の分担（本人合意、今回の計画に限定）

各Waveは統括1名、実装2名、独立レビュー1名。統括が二人の結果を一つの実施記録に集約し、レビューはWave全体で一つの審査記録を残す。

- W7 は Orch-D（high）。Gnome 2名（high）が追加・後付けの実証と別体格・制作手順を分担。Review-Sylph（medium）が追加の独立性と再生証跡を確認。
- W8 は Orch-E（high）。Gnome 2名（medium）が統合・復帰と同時負荷・長時間の計測を分担。Review-Sylph（high）が境界と残存リスクを最終確認。
- 既存の合格証跡を引き継ぎ、同じ条件の一括試験・撮影・全数検査を各担当で繰り返さない。実装担当が条件と結果を記載し、審査担当は変更の影響、証拠不足、矛盾がある箇所に絞って再検証する。GPUは一人ずつ使用する。

## 進捗

- W0 開始。A・B・C・Dで境界設計と資産保全を並行する。
- W0 [A](../waves/chappy-stage3d/wave-0-a.md)・[審査](../reviews/chappy-stage3d/wave-0-a.md)、[B](../waves/chappy-stage3d/wave-0-b.md)・[審査](../reviews/chappy-stage3d/wave-0-b.md)、[C](../waves/chappy-stage3d/wave-0-c.md)・[審査](../reviews/chappy-stage3d/wave-0-c.md)、[D](../waves/chappy-stage3d/wave-0-d.md)・[審査](../reviews/chappy-stage3d/wave-0-d.md)。全担当合格。[制作原本と再現手順](../../../../experiments/chappy-stage3d-motion/README.md)を保全。旧tmpに依存せず58件の生成一致、全52本・63組と視線39件を照合。初回の2作品の正面画角は推定。W1開始。
- W1 [A](../waves/chappy-stage3d/wave-1-a.md)・[審査](../reviews/chappy-stage3d/wave-1-a.md)、[B](../waves/chappy-stage3d/wave-1-b.md)・[審査](../reviews/chappy-stage3d/wave-1-b.md)、[C](../waves/chappy-stage3d/wave-1-c.md)・[審査](../reviews/chappy-stage3d/wave-1-c.md)、[E](../waves/chappy-stage3d/wave-1-e.md)・[審査](../reviews/chappy-stage3d/wave-1-e.md)。全担当合格。旧2Dカタログ396通りと身体別候補、Unity Replayで5構成の初回描画を確認。Cの広域検査で既存の記憶保存試験1件と型診断6件を分離。W2開始。
- W2 [A](../waves/chappy-stage3d/wave-2-a.md)・[審査](../reviews/chappy-stage3d/wave-2-a.md)、[B](../waves/chappy-stage3d/wave-2-b.md)・[審査](../reviews/chappy-stage3d/wave-2-b.md)、[C](../waves/chappy-stage3d/wave-2-c.md)・[審査](../reviews/chappy-stage3d/wave-2-c.md)、[E](../waves/chappy-stage3d/wave-2-e.md)・[審査](../reviews/chappy-stage3d/wave-2-e.md)。全担当合格。隔離実親・Unity・Spout2受信で配信とDiscordの固定入力8文と停止3回。無音・模擬VC、実OBS未試験。旧接続競合修正は実WSで再試験。W3開始。
- W3 [A](../waves/chappy-stage3d/wave-3-a.md)・[審査](../reviews/chappy-stage3d/wave-3-a.md)、[B](../waves/chappy-stage3d/wave-3-b.md)・[審査](../reviews/chappy-stage3d/wave-3-b.md)、[D](../waves/chappy-stage3d/wave-3-d.md)・[審査](../reviews/chappy-stage3d/wave-3-d.md)、[E](../waves/chappy-stage3d/wave-3-e.md)・[審査](../reviews/chappy-stage3d/wave-3-e.md)。独立レビュー全担当合格、**本人が全件を確認し、違和感は特になく以前の演技品質が十分維持されていると評価。W4以降を承認**。比較は `tmp/chappy-w3-d/review/index.html`（7場面×3画角）。5.23秒の側面、手の上げ下げ途中と第三割込を確認。隔離実機で6本8組16文、最終約97秒で入力失効0。試験用の同期保存による空白を分離。実OBS・実音声は未確認。Unity側の絶対パス260文字以上の制約は残る。
- W4 開始。A・B・C・Dで待機と視覚反応を統合する。
- 本人の追加決定。W6で「画面の変化に目を向ける」は配信・Discordとも初期ON。場ごとに変更・保存し、明示OFFを尊重する。短期的直観の思考がOFFでも視線ONなら選択窓を観測する。
- W4 [A](../waves/chappy-stage3d/wave-4-a.md)・[審査](../reviews/chappy-stage3d/wave-4-a.md)、[B](../waves/chappy-stage3d/wave-4-b.md)・[審査](../reviews/chappy-stage3d/wave-4-b.md)、[C](../waves/chappy-stage3d/wave-4-c.md)・[審査](../reviews/chappy-stage3d/wave-4-c.md)、[D](../waves/chappy-stage3d/wave-4-d.md)・[審査](../reviews/chappy-stage3d/wave-4-d.md)。全担当合格。3D待機22本、72条件・610候補、3作品の反応39件一致。`tmp/chappy-w4-d/review/index.html` で2D OFF/ON・3D試作/製品・3分連続を確認できる。W5開始。
- W5 [B](../waves/chappy-stage3d/wave-5-b.md)・[審査](../reviews/chappy-stage3d/wave-5-b.md)、[D](../waves/chappy-stage3d/wave-5-d.md)・[審査](../reviews/chappy-stage3d/wave-5-d.md)、[E](../waves/chappy-stage3d/wave-5-e.md)・[審査](../reviews/chappy-stage3d/wave-5-e.md)。全担当合格。`tmp/chappy-w5-d/review/index.html` に52本×3画角。実機で63組すべて開始、56切替中3回は待機IDが1標本入るが計測関節は角度変化なし。W6開始。
- W6 [A](../waves/chappy-stage3d/wave-6-a.md)・[審査](../reviews/chappy-stage3d/wave-6-a.md)、[B](../waves/chappy-stage3d/wave-6-b.md)・[審査](../reviews/chappy-stage3d/wave-6-b.md)、[C](../waves/chappy-stage3d/wave-6-c.md)・[審査](../reviews/chappy-stage3d/wave-6-c.md)、[E](../waves/chappy-stage3d/wave-6-e.md)・[審査](../reviews/chappy-stage3d/wave-6-e.md)。全担当合格。切替時の映像空白は2.97〜9.38秒。実OBS受信と本番の通話は未確認。W7から上記の分担で再開。
- W7 [D](../waves/chappy-stage3d/wave-7-d.md)・[審査](../reviews/chappy-stage3d/wave-7-d.md)。独立審査合格。手振りの2D検証資産後付け、待機・仕草の追加を確認。実2Dの腕描画は未確認。Remie v1.8振袖版は顔・視線の不足と自律時の袖補正に制約。通常衣装は未検証。W8開始。
- W8 [E](../waves/chappy-stage3d/wave-8-e.md)・[審査](../reviews/chappy-stage3d/wave-8-e.md)。接続回数の検査を修正し再審査合格。回帰100件、隔離UnityでRemie v1.7とチャッピーの同時送信10分、各約59.9fps。実OBS・ゲーム併用、実音声・VC、手の描画、切替時の空白の許容判断を含む本人確認は未完了。
- 通常環境に反映後、本人がチャッピーの実機確認を完了し、問題なしと評価した。個別のOBS・VC等の試験条件は未記録。別件のRemie通常衣装はモデル設定に指30本を復元し、本人が改善を確認した。
