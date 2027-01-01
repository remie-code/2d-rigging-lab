# W2 B　自律入力と Unity の基本演技

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)・[W0 の契約](wave-0-b.md)・[W1 のモデル検証](wave-1-b.md)に基づく。

## 実装

- [親側の接続](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)は自律の入力先が確定してから出力を開始する。非同期処理の前後で所有者を確認し、競合時は遅れて届いた解除関数も呼ぶ。追跡の開始順は従来どおり。[通信](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-transport.ts)は ready の supportsAutonomousV1 が有効な子に限り使用し、顔・手と排他にした。
- 親は[承認一覧](../../../../../apps/runtime-player/src/main/stage/three-d/autonomous-approval.ts)を64 KiB の範囲に分割して送り、[StageMotionLibrary](../../../../../packages/stage3d-format/Runtime/Motion/StageMotionLibrary.cs)が各ファイルの ID・ハッシュ・調整と実モデルの能力を再検査する。親は各ページの応答を集約し、最後に能力を公開する。演技なしや不正な調整でも基本動作を維持する。W2 で再生できるのは[顔のトラック](../../../../../packages/stage3d-format/Runtime/Motion/StageClip.cs)に限り、未実装の身体トラックを要求する作品を候補に含めない。
- 親はイベントを順に送信し、フレームは応答待ち1件と未送信の最新1件に限る。[受信側](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageAutonomousInbox.cs)は owner・generation・sectionIndex を比較し、同文一度の play、end 後の余韻、次の begin と cancel による解放を描画前に処理する。口形の和と開度を検査し、frameSeq の逆行は破棄する。親では待機中に250 ms 以上経った未送信値を破棄し、子は受信から250 ms 超のフレーム値を解放する。
- [StageAutonomous](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageAutonomous.cs) が最終ページで追跡を切り離す。[自律演技](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/AutonomousDriver.cs)は5母音を各 Mouth と対応する Ink に等量で出し、既存の表情合成と揺れを通す。基本待機には不定間隔の瞬き、口角と小さな頭の向きの変化を使い、腰や胸の周期的な上下動は加えない。親の neutral・gaze は W2 では null。顔だけの持続姿勢と一時仕草の寿命は CPU で確認した。

## 検証結果

| 対象 | 実行条件と結果 |
|---|---|
| 親 TS | `apps/runtime-player` の Vitest で three-d-runtime 60件、stage-three-d 6件、hand-delivery 31件、wire 9件、selection/stage-three-d.integration 18件の計124件と型検査が成功。模擬子で旧子・競合・解除、承認分割・調整、送信の集約と失効を確認 |
| Format | [Tests~/test.ps1](../../../../../packages/stage3d-format/Tests~/test.ps1) は Unity 同梱、UPM の Newtonsoft.Json 3.2.1 通常・AOT の3構成で各280拒否例を含め成功。未導入、実ファイル名・ハッシュ・UTF-8・調整不一致、ロード後のファイル変更、能力不足と未実装の身体役、端点と小数時刻を検査 |
| Unity 通信 | [transport/test.ps1](../../../../../apps/player-3d/tests/transport/test.ps1) は同じ3構成で各39拒否例を含め成功。ループバックで ACK、認証後の順序、遅着、同描画前の play→cancel、切断と終了監視を確認 |
| Unity 演技 | [host/test.ps1](../../../../../apps/player-3d/tests/host/test.ps1) は段階的な有効化、割込み、待機・失効・再開、送信解除と障害試験に合格。実際の StageMotion・StageClip・AutonomousDriver に模擬メッシュを接続した試験も7・19・22役で成功。5母音と Ink、口角、閉眼、驚き・苦笑、閉口と揺れの経過を確認。既存 `experiments/player-stage-phase3/motion/integration/{test,compile}.ps1` の追跡・復帰、両構成のコンパイルも成功 |
| ビルド | Unity 2022.3.22f1 Win64、Spout2 SDK 2.007.017、`./apps/player-3d/build.ps1 -Isolated -SpoutRoot <SDK>` で隔離版を生成。通常版の C# は Unity のコンパイラ設定から隔離専用定義を外し、別配置へのコンパイルを確認。通常版の置換、登録先や制作モデルの変更は行っていない |

実子は `apps/player-3d/local/build-isolated/Stage3D.exe`。E に引き渡した。[隔離版の記録方法](../../../../../apps/player-3d/README.md)に従い `STAGE_TEST_AUTONOMOUS_LOG` で姿勢適用後の時系列を採れる。会話経路、音声、実描画と受信側の確認は E の試験で区別する。W3 は身体・指・接地と接触、表情を含む割り込みの連続性、W4 は待機作品と画面注視を扱う。
