# W8 E　配信・Discordの回帰と3D同時稼働の独立レビュー

**接続回数の検査を1回修正し、再審査で合格。** [計画](../../orchestration/chappy-stage3d-wave-plan.md)と[本人合意](../../../architecture/stage3d-neutral-gaze.md)に沿って[実施記録](../../waves/chappy-stage3d/wave-8-e.md)を確認した。判定は隔離環境と模擬入力の範囲に限る。審査では実機を再起動せず、実施担当の試験結果と保存された計測値を用いた。

## 会話と切替

- [統合試験](../../../../../experiments/chappy-stage3d-motion/verification/integration.test.mjs)の初版は終了後の生存ソケット数を数えており、途中の再接続を見逃せた。[模擬サーバー](../../../../../apps/soul/agent/src/test-support/ws-double.mjs)の修正で、接続受理時に累計を増やし、切断後も保持することを確認した。従来の生存数は変わらない。担当の再試験16件とPlayerの84件で計100件。配信・Discordの各2件で累計は1だった。
- [固定発話](../../../../../apps/soul/agent/src/test-support/stage3d-speech.mjs)の判定差し替えは試験用で、既定の選択と接続先の制限を維持した。再生開始と旧版のplayを待って空候補を送り、閉口指示の受信時に新版の候補、旧版の受理応答の順に返す。旧第2文の先読みを許しても、送信履歴で旧第2文の再生、旧演技の再送、新旧発話IDの混同を検出できる。中断は2Dから3D、KILLは逆方向の組合せを確認した。
- [W1](wave-1-e.md)の2Dカタログと追跡分離、[W2](wave-2-e.md)の固定母音・専用受信、[W6](wave-6-e.md)の実機での切替・障害復帰と整合した。実機での障害挿入は配信役の単独試験。出力枠と送信名は維持されても可視画の間隔が約2.97〜9.38秒に広がった。

## 同時稼働の再照合

[起動処理](../../../../../experiments/chappy-stage3d-motion/verification/soak.mjs)の隔離版検査、個別の送信名、停止後の終了・登録解除を確認した。本試験 `apps/player-3d/local/soak-4IfMiL` の[再集計](../../../../../experiments/chappy-stage3d-motion/verification/soak-report.mjs)に加え、生CSVから次を独立に計算した。

- 顔入力の最初と最後の更新に両送信機の時計を合わせた共通区間は599,992.134ms。Remie v1.7 GarmentKnotは35,932枚、59.886fps、最長間隔33.261ms。chappy-33-liteは35,938枚、59.897fps、最長45.134ms。いずれも送信側のGPU転送完了時刻を使った。メモリ20標本の範囲は入力開始から約1〜571秒で、停止時の値は含まない。
- 顔の送信フレームと自律ログで同一番号の連続をまとめると、双方とも1〜13,096の全連番だった。自律側を入力番号で10分割し、全区間で顎を引く仕草と口の変化を確認した。有効行の `Mouth_A` と `Ink_A` は全件一致した。
- 顔の `Stale` は最終標本数13,096で一度遷移し、[終了時](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs)に同じ状態を再掲している。遷移の時刻は記録されず、出力停止との前後は確定できない。[手の受領応答](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageTransport.cs)は遅着時にも返るため、13,096件から指の動きや鮮度は判定できない。

10分という時間と使用モデルは今回の検証上の選択。実カメラ、ゲーム、OBSでの同時受信、実音声・VC、通常の配信時間での安定性、映像の空白の許容可否は本人の実運用確認に残る。今回の値から別衣装・別体格や、両者の同時稼働中の障害復帰までは保証しない。
