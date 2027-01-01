# W4 B　待機と視線の独立レビュー

2027-01-01　**W4 Bは合格。** [実施記録](../../waves/chappy-stage3d/wave-4-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[映画館版の合意](../../../architecture/stage3d-neutral-gaze.md)、[W0 B](../../waves/chappy-stage3d/wave-0-b.md)・[W0 D](../../waves/chappy-stage3d/wave-0-d.md)・[W3 B](../../waves/chappy-stage3d/wave-3-b.md)に照らし、未追跡分を含めて確認した。

## 実装と再試験

- [Format](../../../../../packages/stage3d-format/Tests~/test.ps1)と[通信](../../../../../apps/player-3d/tests/transport/test.ps1)をUnity同梱、UPM通常・AOTの3構成で各303件・44件の拒否例を含め再実行し合格。能力や校正の不足時に対象を外すことと、一時仕草の両端が元の姿勢を変えないことを確認した。
- [身体](../../../../../apps/player-3d/tests/body/BodyTests.cs)で発話6本と持続15本を再生し、仕草7本を顎に手を添えた模擬姿勢に重ねた。映画館の3姿勢はすべて画面を見る場面に限定される。終端の保持、仕草の途中解除、発話への割り込み、接触の保持と解放、復帰中の再割り込みを確認。足首ずれと手首目標誤差の最大値は0.8倍・30 fpsで0.00012 mmと0.00026 mm、1.15倍・60 fpsで0.00013 mmと0.00034 mm。模擬骨格の値であり、実モデルの見え方は含まない。
- [Host](../../../../../apps/player-3d/tests/host/HostTests.cs)と[顔](../../../../../apps/player-3d/tests/host/AutonomousFaceTests.cs)を再実行し合格。通番を子セッション内で比較し、単独待機のowner 0へ戻れる。通信失効後の同じ選択で姿勢だけを復元し、発話と競合した仕草や描画前に上書きされた仕草は通知しない。発話へ切り替えても実時間の母音とInkは独立し、接触中の頭の反応は抑える。周期的な呼吸は加わっていない。
- [視線](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousGaze.cs)は新しい対象の採用から160 ms後に瞳が先行し、顔は遅れて動く。明示注視が最大の間は反射を消す。事前確認で世代変更時に頭が1描画で中央に戻る点を指摘した。修正後は古い目標、反応待ち、瞳の反射を消し、頭の表示角度だけを360 msかけて新しい反応へ移す。30・60・120 fpsの反対隅への切替試験で各軸の変化が毎秒40度未満であることと、対象喪失時の減衰を確認した。
- 親のthree-d-runtime、stage-three-d、wireの69件・6件・9件と型検査を既設のVitestとtscで再実行し合格。[通信処理](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-transport.ts)は子が明示的に対応を返したときだけepochを送る。応答待ちの間に解除と次の設定が重なった場合も、新しい子は世代の変更を識別し、旧子には従来の3項目が届く。

## ビルドの照合

初版のAssembly-CSharpとFormatのSHA-256は先頭が `B3EF89B5` と `CC957804`。初版には頭の角度を引き継ぐ修正は含まれない。

最終隔離版のビルド成功ログを確認し、`Assembly-CSharp.dll` のSHA-256が `F6021FED2EB86151307C19D5420BA28216A782C46825D5E9AF3C197CB0960F27` で実施記録と一致した。Formatは初版と同一。最終DLL内の `AutonomousGaze.Advance` を読み、160 msの反応待ちと360 msの頭の移行処理が含まれることも確認した。UnityやGPUは再起動していない。Dの比較映像、実配信とOBS受信は本判定の対象外。
