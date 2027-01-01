# W5 B　全発話の共通再生と待機の接触の独立レビュー

2027-01-01　**W5 Bは合格。** [実施記録](../../waves/chappy-stage3d/wave-5-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W0 B](../../waves/chappy-stage3d/wave-0-b.md)・[W0 D](../../waves/chappy-stage3d/wave-0-d.md)、[W3](../../waves/chappy-stage3d/wave-3-b.md)・[W4](../../waves/chappy-stage3d/wave-4-b.md)と照合した。

## 独立再試験

- [制作対応表](../../../../../experiments/chappy-stage3d-motion/catalog/takes.json)と[配布先の対応付け](../../../../../apps/runtime-player/assets/performance-bindings/3d)の演技・注視先・クリップIDは44演技、52本、63組で全件一致した。[ホスト試験](../../../../../apps/player-3d/tests/host/test.ps1)の `-Catalog` で、正式63組の14,796標本とコンパイル後に別名を付けた1本の148標本を確認した。40 Hzで全22役の範囲、母音とInk、移行後の14,031標本の表情、別名を含む128回の割り込みが合格。製品の再生・表情処理に試験用のライブラリ、身体、メッシュを組み合わせている。
- [身体試験](../../../../../apps/player-3d/tests/body/test.ps1)の `-ExpectedSpeechCount 52` で発話52本・持続15本・仕草7本、指30節、各発話を切替元・切替先にする52回の割り込みを検査した。模擬骨格の足首ずれと手首目標誤差の最大値は0.8倍・30 fpsで0.00012 mmと0.00026 mm、1.15倍・60 fpsで0.00015 mmと0.00034 mmだった。
- [顎の補正](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/ChinContact.cs)は、同じ持続姿勢で部分接触の重みが変わらない場合に前回のIK適用前の腕の回転を使う。発話への切替や解放には従来の処理を使う。両体格で実データのcinema-chinを保ち、chin-dipの800 ms時点でfollow-lineへ切り替えた。2秒間の重みは全標本0.800000。切替瞬間の前後と、2秒後の通常再生との比較で49関節の位置差は0.1 mm未満、角度差は0.1度未満だった。
- [親の分割送信](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-approval.ts)は64 KiB制限に加え、発話と待機の合計を1ページ16件までとする。最終ページの応答まで有効化しない。three-d-runtime、stage-three-d、wireの計85件、型検査、実子試験の `--check` が合格した。
- [Format試験](../../../../../packages/stage3d-format/Tests~/test.ps1)をUPMのAOT版Newtonsoft.Jsonと `-Distribution` で再実行し、303拒否例と配布検査に合格。模擬階層で発話／待機の有効数は全能力52／22、19役24／22、7役0／2、指なし0／6、脚校正なし0／2、顎校正なし51／21。承認後の変更と追加は反映されず51／22、再承認で53／22。全能力では16・16・16・16・10件に分かれ、C#読込は合計3,554 ms。8条件40ページの最長は1,193 msで、通信と描画の時間を含まない。

## 隔離実機の証跡

ビルド成功ログとAssembly-CSharpのSHA-256（先頭 `90B3FDE0`）を確認。[実子試験](../../../../../apps/player-3d/tests/autonomous-chin.mjs)の `apps/player-3d/local/chin-fPZaUx/` でUnityログと要約を読み、CSVの1,702標本を再集計した。仕草切替前後184標本は入力有効で重み0.8、腕のフレーム間角度差は切替時0度、区間最大0.44937度。これは骨の計測であり皮膚の接触は判定していない。

実機で52本と待機22本を一括承認した3,706 msは分割前の値。分割後の通し試験はE、映像の比較はDの検証範囲とした。本レビューでUnity・GPUは再起動していない。
