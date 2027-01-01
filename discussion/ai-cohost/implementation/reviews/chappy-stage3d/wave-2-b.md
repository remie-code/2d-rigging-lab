# W2 B　独立レビュー第1回

2027-01-01　**合格。W2 Bの修正依頼なし。** [実施記録](../../waves/chappy-stage3d/wave-2-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W0](../../waves/chappy-stage3d/wave-0-b.md)・[W1](../../waves/chappy-stage3d/wave-1-b.md)と照合。未追跡分を含むFormat、Unity、親の3D通信・選択と試験を確認した。

- [Aの選択経路](../../waves/chappy-stage3d/wave-2-a.md)と合わせて、自律入力は対応する子だけで最終ページまで承認し、初回フレームの送信受付後に出力を接続する。受領ACKは非同期。旧子の追跡、競合時の解除と遅着の破棄、調整の省略と不一致、未対応の身体演技を候補から外す処理を確認。
- 親の送信順と子の受信処理で、同じ文の重複、end後の余韻、描画前の取消、フレームの集約と250 msの失効を確認。CPUで標準構成のFormat（280拒否例）、Hostと自律表情（7・19・22役）、Transport（39拒否例）を再実行し合格。Vitestは記録の5ファイル124件と追加のpackaging 25件が合格。
- [Eの実機記録](../../waves/chappy-stage3d/wave-2-e.md)の隔離版実行ファイルと `Assembly-CSharp.dll`、`RiggingLab.Stage3D.Format.dll` のハッシュがBのビルドと一致。記録全体の1,322行で5母音のMouthとInkに不一致なし。受信中の1,243サンプルは失効0で、瞬きと揺れを確認した。

Unity・GPU・ビルドは再実行していない。実機記録は固定発話とSpout2受信機を使用し、実音声・OBS本体・実カメラは未確認。W3では同じclipIdへの再割り込みも別の開始と識別して姿勢を引き継げるか確認する。W4で待機・視線を接続する。
