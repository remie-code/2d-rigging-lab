# Runtime Player ハンドトラッキング製品統合計画

2026-12-29　[判断と利用体験](../../architecture/hand-tracking-product.md)

製品は feature/player-hand-tracking（master 4a462436 起点）、比較基準は experiment/player-hand-tracking の 4f3990d4。専用worktreeはそれぞれ tmp/hand-tracking-product と tmp/hand-tracking。実験側は参照専用。元のmaster作業場所にある未コミットのGPU待機等の変更は別件。統合前に再確認する。

## 進行と責任

Undineが設計、領域間の境界、ユーザーゲート、目視評価を担当。各Orch-Sylphは実装・テストをGnome、独立検証を別のReview-Sylphに委譲。各担当は ../reviews/hand-tracking-product/w{番号}-{a,b,c,d}.md に根拠、テスト、ループ回数、裁量、判定と残件を記録。最大5回、改善停止またはユーザー判断で上申。モデルは親と同じAstraを基本としHigh、設定UI・定型テストはMedium想定。

| 領域 | 専有する範囲 |
|---|---|
| A 観測 | 推定子、カメラ、前後処理、GPU、観測安定化 |
| B 身体 | Stage3D、専用形式、Exporter、IK、衣装 |
| C 操作 | Runtime Player、設定、接続、子管理、入力配送 |
| D 検証 | 独立比較、再現手順、負荷、利用条件、配布 |

各Waveで必要な領域だけ起動。GPU負荷試験、同じUnity環境や配布先への書込みは直列化。既存の実験・製品・配布物は上書きしない。本人が開始するまで実機カメラ・UDPを開かない。公開画像・合成から始め、必要な実験録画は許可済みのローカル範囲で扱う。実測、顔や動き由来のデータ、生成物、依存バイナリは外部専用領域を使い、個人データは本人・管理者・SYSTEMに限定。製品実行時にはこの私有環境に依存しない。

## 進行記録

- Wave 0　[A](../reviews/hand-tracking-product/w0-a.md)・[B](../reviews/hand-tracking-product/w0-b.md)・[C](../reviews/hand-tracking-product/w0-c.md)・[D](../reviews/hand-tracking-product/w0-d.md) を確認。C++とDirectMLを採用。手元の重みで比較し、利用条件が未確定の重みは同梱しない。両衣装に指関節が残り、振袖の袖制御は別途検証する。
- Wave 1　[A](../reviews/hand-tracking-product/w1-a.md)・[B](../reviews/hand-tracking-product/w1-b.md)・[C](../reviews/hand-tracking-product/w1-c.md)・[D](../reviews/hand-tracking-product/w1-d.md) が独立レビューを通過。[観測仕様](../../architecture/hand-observation-v1.md)、任意の指定義、旧形式互換、顔と手の独立配送、RGB24の逐次再生を確認。実通信はWave 3で扱う。

- Wave 2　[A](../reviews/hand-tracking-product/w2-a.md)・[B](../reviews/hand-tracking-product/w2-b.md)・[D](../reviews/hand-tracking-product/w2-d.md) が独立レビューを通過。通常衣装・挙手時のみの[同期比較](../../../../experiments/hand-tracking-parity/README.md)で本人もほとんど違いを感じず、ゲート1合格。録画は腕の反転OFF、ONは合成検査のみ。信頼度の数値比較と実機遅延の判定は含まない。

- Wave 3　[A](../reviews/hand-tracking-product/w3-a.md)・[B](../reviews/hand-tracking-product/w3-b.md)・[C](../reviews/hand-tracking-product/w3-c.md)・[D](../reviews/hand-tracking-product/w3-d.md) が独立レビューを通過。通常衣装の複製で専用Playerを起動。顔の自動接続・手・配信出力は初期OFF。本人が実機で確認し問題なしと判断、ゲート2合格。負荷と振袖はWave 4で扱う。

- Wave 4　[A](../reviews/hand-tracking-product/w4-a.md)・[B](../reviews/hand-tracking-product/w4-b.md)・[D](../reviews/hand-tracking-product/w4-d.md) が独立レビューを通過。OBS起動・ゲームなしで通常衣装の録画再生を比較。自律2D併用時は瞬間的な描画遅延あり。袖根補正後の振袖も本人が実機で確認し、ゲート3合格。袖口の折れ、実際のOBS受信と長時間負荷は別途注意。

- Wave 5　[A](../reviews/hand-tracking-product/w5-a.md)・[B](../reviews/hand-tracking-product/w5-b.md)・[C](../reviews/hand-tracking-product/w5-c.md)・[D](../reviews/hand-tracking-product/w5-d.md) が独立レビューを通過。Windows x64 本人用を別置きで完成。既存のタスクバー先・登録を保全した。[起動と設定](../../../../apps/runtime-player/HAND-TRACKING.md)・[設置と切り戻し](../../../../experiments/hand-tracking-parity/release/README.md)。製品実行ファイルを試験設定で検査。実機での本人確認はWave 4版。重みの利用条件が未確定なので収益化配信と第三者提供は保留。通常環境への統合時は別作業のGPU待機変更と整合させる。

## 通常環境への統合

本人のゲート3承認および別置き製品の確認工程を経て、GPU待機処理 a3da0dc2 と手の追跡 5673e889 を 9d355df4 で統合。通常のタスクバー起動先を維持して両機能を含むビルドへ更新した。既存の登録と設定は維持。通常・振袖の定義を更新し、本人保有の重みをユーザーデータ内に別置きした。普段の配信者用Playerで[手の設定](../../../../apps/runtime-player/HAND-TRACKING.md)を行う。別置き版の設定は引き継がない。

[Stage3D](../reviews/hand-tracking-product/integration-b.md)・[Player](../reviews/hand-tracking-product/integration-c.md)・[配布と復旧](../reviews/hand-tracking-product/integration-d.md)。通常版の起動検査には隔離設定を使った。収益化配信・第三者への再配布に関する留保は継続。

## Wave 0　技術選定・再現基準

- A　C++とONNX Runtime DirectMLの最小試作。カメラ取得の成立性は合成や録画で検証可能な部分と実機待ちを分ける。入力変換、推定、復号、CPU割当、同一入力での差と性能、配布依存を調べる。品質や費用に難があればPython同梱も比較する。
- B　登録済み通常・振袖の実物で指階層、軸、ウェイト、変形、袖骨と失われた制御を調査。実験NodeとUnityに分かれた保持・IK・描画の移植単位と比較条件を決める。
- C　既存の入力スロット、接続世代、反転、Stage3Dへの配送、子監視を調べ、顔と手が互いを待たない契約案を提示。
- D　RTMWの当該重み、コード、依存物の利用・収益化・再配布を一次資料で分ける。入手と配布の判断、独立比較に必要な実験版、入力と検査方法を固定。条件不明の重みを組み込まない。
- A/B/Dは独立した技術的リスク、Cは境界だけ先行。合格は移植の技術選択と検証可能な基準、利用条件に応じた方針が揃うこと。未確認を許諾とみなさず、判断が必要なら対象を限定して上申。

## Wave 1　契約とモデル形式

A/Cが推定子と親、B/CがStage3Dとの契約を確定。時刻・原点・左右・単位・信頼度・欠測・保持・追跡喪失を区別する。Bが任意指定義とExporterを拡張。Dが合成・外部録画再生の検査を準備。旧モデル、新形式、指なし、不正入力、順序逆転、入力停滞の検証を通し、両側が独立に進めること。

## Wave 2　推定と身体表現 → 本人ゲート1

Aが推定子と最新入力優先・終了処理、Bが既存姿勢に挙手・IK・指・復帰を統合。Dが同じ映像・顔入力・画角で採用実験版と移植版を同期比較。左右反転、ピース保持、頬、画角復帰、手振り、脱力を確認。独立レビュー後、本人が左右の比較を見て品質を判断するまでW3を開始しない。

## Wave 3　Player統合 → 本人ゲート2

Cを中心に設定保存、カメラ選択・状態・プレビュー、共通接続、個別OFF、再接続、モデル交換、障害分離を実装。A/Bは接続差分のみ。Dは2D、チャッピー用との同時起動、機器競合、異常終了、非表示時のSpout2継続を確認。本人がいつものPlayerで初回と再起動、手だけの停止を確認する。

## Wave 4　実機品質・負荷・衣装 → 本人ゲート3

Bは通常衣装と振袖を別評価。袖の垂れ、手振り、復帰、貫通を確認し、大規模な物理追加は相談。A/Cは実機の問題だけ修正。DはOFF/ON、OBS、相方、可能なときにゲーム・長時間を同条件で比較。推定、描画、表示通知、体感、CPU・GPU・VRAMを区別。本人が配信投入の可否を判断。

## Wave 5　製品化

D主導で初期環境、依存・ライセンス、ビルドと配布、カメラなし、2D・自律回帰、停止時解放と孤児プロセスを検証。A/B/Cは必要箇所のみ。実験環境なしの再現、残課題、運用・開発記録を揃える。
