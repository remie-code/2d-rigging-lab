# W5 E　全63組の選択と実機再生の独立レビュー

**再審査1回目で合格。要修正は解消。** [Eの記録](../../waves/chappy-stage3d/wave-5-e.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W3の実機検証](wave-3-e.md)、[W4の待機合成](../../waves/chappy-stage3d/wave-4-b.md)と照合した。実機記録は `e0302339-c36d-44ab-a680-757cda3ad5a9`。Unity・GPUは再起動していない。

## 初回指摘と再審査

初回の集計では世代内の56回がすべて尺内の切替であることは確認できたが、演技間に待機IDが出た3標本を区別できなかった。修正後の [catalog.py](../../../../../experiments/chappy-stage3d-motion/verification/catalog.py) を `--measure` で再実行した。CSVの行順から独立に調べた結果と一致し、直接の切替53回、21→22・33→34・59→60で各1標本の待機を確認した。追加の `directSwitches` と `switchGaps` 以外は保存時の集計と全項目一致した。

[入力](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageAutonomousInbox.cs)が begin で旧クリップを解除し、play 前に描画すると[再生器](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAutonomous.cs)が待機IDを記録し得る。[身体](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/AutonomousBody.cs)と[顔](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousDriver.cs)は直前の姿勢と表情を引き継ぐ。3件とも待機行と次の演技の開始行で、腰・胸・頭・右腕・指の角度差は記録精度で0°、口角は直前と同じ。入力失効はない。各イベントの受信時刻、1標本の見え方は未確認。

## 検証結果

- [配布試験](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/stage3d-speech-distribution.integration.test.ts)は隔離環境で履歴保存2件が失敗。ハードリンクを作れる通常環境で一時プロファイルとローカル接続を使い13件すべて合格した。旧2D併用、6本限定・全52本承認、能力不足、各要求と再生イベントを確認した。
- 保存ビルドのSHA-256は配布163ファイルを含む171件すべて一致。実機と同じ親を使った模擬子の記録 `a9192876-ac2e-45bb-b707-17fe4de3aa13` で承認5ページの発話・待機が順に16・0、16・0、16・0、4・12、0・10、最終フラグは末尾のみ。74参照のIDとハッシュが一致した。実機の個々の承認パケットは未収録。
- [2接続の検査](../../../../../experiments/chappy-stage3d-motion/verification/representatives.mjs)の旧版・旧所有者の拒否、新接続の版省略の受理と完了記録を照合。実子の「あ」72%、「お」76%を再計測した。[旧2D採用一覧](../../../experiments/motion-library-astra-63/reviewed.json)の44演技・52本・63組を独立に展開し、広告、7世代×9文の選択・受理、Unityの再生番号と全件一致。同一クリップの注視先変更11回も別番号で始まった。56回の割込みは元の尺を最短でも1,093.959ms残した。初期と各世代終了後の8区間に待機姿勢が戻った。
- Unity 5,677標本で失効0。各文で5母音すべてが動き、MouthとInkは全件一致。QPCの保存両端を含む94.6209342秒に単一接続の有効な読取6,082回、画素変化5,678回、変化間隔は最大31.0456ms。縮小画像146枚すべてで透明・不透明画素を確認。専用受信機のソース、隔離名簿、認証URLを残さない記録、試験プロファイルとキャッシュの削除も確認した。

Eは固定判断と無音PCMで1文1,300msの開始・割込みを検証した。[全尺比較はD](wave-5-d.md)が担当。実OBS・音声・配信・VC、全22待機の実表示は対象外。裁量として今後は必要な切替の前後だけ画像を密に残すと、短い変化の見た目も確認しやすい。
