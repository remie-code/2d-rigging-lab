# チャッピーの視覚の直感を録画で試す

2026-12-22 合意。[体験と指定映像](../../cognition/visual-intuition.md) ／ [研究根拠](../../research/visual-habituation-2026-12.md)。master 6d886af2 から codex/visual-intuition。実験は apps/soul/experiments/visual-intuition/ に閉じる。大きな動画・解析キャッシュはGit管理外。配信経路・モデル・外部推論には触れない。

## 役割と進行

Undineが各Waveの根拠と残件を受領し次を起動。Orch-Sylph 1名が一貫して進行と入出力を管理。Gnome Aは素材・観測・検出、Bは画面。Review-Sylphが独立にテストと実物を確認、問題は担当に戻し再検証する。全員親と同じモデル、highを希望。各Waveの報告は implementation/waves/visual-intuition/、独立判定は implementation/reviews/visual-intuition/ に残す。完了前に次のWaveを開始しない。本人の感覚の確認は最後にまとめる。

### Wave 1　素材と時刻を揃える

Aのみ。配信元の参照可否を先に確認し、指定の3本を5:00、1:01:50、11:40から各約5分。利用可能な映像からゲーム部分を確認し、配信枠・アバター・遮蔽の影響と実区間を記録する。観測用縮小映像と見返し用映像で元時刻・位置の対応を維持。入力、再現手順とWave 2の受け渡しを定義。開始・途中・終端で対応確認。取得制約は回避せず報告し、未確認の素材を合格としない。

### Wave 2　アークナイツで検出と再生をつなぐ

時刻・座標・強度とイベントの契約を固定後、AとBを並列。Aは白黒320×180、10Hz、16×9区画、直前3秒と最新0.3秒を初期値とし、動きの量の上下両方向のずれ、普段のばらつき、重複抑制と計測を実装。未来参照禁止。静止・反復・停止・再開・局所変化、同じ接頭部で未来だけ違う入力をテスト。初期履歴不足や欠落を区別する。

Bは再生、シーク、直感の領域・時系列・強度、ヒートマップ、表示切替、前後移動と直前からのリプレイ、感度変更と元設定の復元を担当。検出ゼロ時も見返せること。実画面で映像と重ねた位置・時刻、操作後の同期を検証。最初の設定と結果は保存する。

### Wave 3　同じ感度で3本を見返す

Aに測定を集約。Bは3本の切替と再生の確認。毎分件数、間隔、集中・重複、停止や局所変化、カメラ移動、処理時間と測定範囲を記録。クマ・ボス戦・カードの前後や想定外の例を元時刻で示す。未検出も記録し、追加調整は初回と分ける。方式Cや学習は導入しない。実測は discussion/ai-cohost/experiments/ に置き、起動方法と限界を添える。結果が期待と違っても再現・比較できれば実験は成立。配信時の負荷や本人の興味は別評価。

## 進捗

- [Wave 1](../waves/visual-intuition/wave-1-completion.md) は[独立確認](../reviews/visual-intuition/wave-1-review.md)後、実映像各30秒で暫定合格。通常再生が約37秒で止まり、反復再読込は自動承認レビューが拒否した。各5分は生成動画での処理確認に限る。クマの登場は未確認。
- [Wave 2](../waves/visual-intuition/wave-2-completion.md) は[独立確認](../reviews/visual-intuition/wave-2-review.md)合格。前後の映像と位置をブラウザで確認。
- [Wave 3](../waves/visual-intuition/wave-3-completion.md) は各30秒で[独立確認](../reviews/visual-intuition/wave-3-review.md)合格。[実測と見返し方](../../experiments/visual-intuition.md)をもとに本人と確認する。各5分、クマの登場、停止自体への反応は未確認。

## Wave 3 追加検証　実験区間を最低3分に延ばす

30秒版を見た配信者からの希望。本人のYouTube Studioから書き出した3本を使い、同じ開始位置から当初予定の各5分を目指す。方式Bの設定を保ち、従来の30秒の結果を残す。Aは時刻と画角を照合して再測定、Bは長い区間の操作性、独立レビューは後半を含めて確認。検証後に同じURLで見返せるようにする。

[各5分に延長](../waves/visual-intuition/wave-3-extension.md)し[独立レビュー](../reviews/visual-intuition/wave-3-extension.md)合格。全9,000枚の集計と画面の再生を確認。[実測報告](../../experiments/visual-intuition.md)参照。
