# W4 A　待機と画面への反応

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[映画館版の合意](../../../architecture/stage3d-neutral-gaze.md)に従い、[W2の親入力](wave-2-a.md)から [B の再生器](wave-4-b.md)へ [C の視線](wave-4-c.md)と [D の待機](wave-4-d.md)を渡す。以下の製品コードは `apps/runtime-player/src/main/` 起点。

## 親の入力

- `stage/stage-channel.ts` で同じ Stage の 2D・3D に場の状態と視線を接続する。[通信契約](../../../../../apps/runtime-player/src/main/control-channel/contract/channel-neutral.md)に沿い、対応する身体で `intent.gaze` を広告する。未選択と視線非対応の3Dでは広告しない。視線は現在の身体版と、待機文脈を所有する接続に限る。観測世代と連番は発話・場から独立し、旧版や逆行・再送は拒否する。
- `controllers/autonomous/control-channel/channel-gaze-state.ts` は左上原点の座標と強さを受け、ゲーム注視時だけ反映する。寿命は受信から1〜1000 ms。解除、期限切れ、目をそらす、場や身体の交代、切断で破棄する。次の描画前に新しい点が届いたときも、内部の `epoch` で古い反応待ちを失効させる。視線への反応を遅らせるのは各身体の合成処理。
- 同ディレクトリの `stage3d-neutral.ts` は承認済みの待機から、場の3軸と重み・休止時間を使って姿勢と一時仕草を選ぶ。通常は45〜90秒で姿勢を再抽選し、8〜16秒間隔で65%の確率で仕草を試す。集中時は間隔を1.7倍にする。仕草の下の持続姿勢を維持し、発話演技の開始で仕草を止め、演技の尺または中断まで新しい仕草を抑える。未接続時は none / normal / neither で、所有者と世代は0。選択通番は同じ子の稼働中を通じて増える。
- `channel-body.ts` と `role-composition/autonomous-three-d.ts` は親のタイマーから姿勢・仕草・視線・口形を渡す。発話や仕草が注視先を指定するときの重みは Unity で解決する。3Dの仕草は実開始通知があり、現在の身体・接続・場・選択通番・仕草 ID が一致する場合だけ一度通知する。
- 独立審査で、選択後に会話参加状態が変わると遅れて届いた通知が新しい文脈に誤って紐付くこと、別接続が視線を奪えることが判明した。選択時の文脈の版を照合し、同じ3軸の再送と、一度変更した後に同じ値に戻したケースを区別した。最初の待機文脈の受信前と別接続の視線・解除を拒否する。描画を挟む場合と挟まない場合、実 WebSocket で旧所有者の入力が続くことを確認した。

## 親の試験と比較用の入力

`apps/runtime-player/` で旧2Dの実モデルを指定し、通常環境で26ファイル410件と型検査が成功。履歴の保存はハードリンクを使用する。

```powershell
$env:NEUTRAL_MOTION_MODEL_JSON='C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts channel-body.integration.test.ts stage-channel.test.ts channel-request-dispatch.test.ts channel-server.test.ts channel-server-events.test.ts channel-intent-validation.test.ts control-channel-overlay-store.test.ts speech-sentence-motion-integration.test.ts speech-motion-distribution.test.ts speech-motion-assets.test.ts channel-neutral.test.ts speech-timeline-state.test.ts chappy-stage3d-catalog-compatibility.test.ts body-motion-catalog.test.ts neutral-motion-library.test.ts autonomous-three-d.test.ts stage3d-speech-distribution.integration.test.ts channel-protocol-contract.test.ts channel-gaze-state.test.ts stage3d-neutral-replay.test.ts autonomous-neutral-motion.test.ts contextual-motion.test.ts input-subsystem.test.ts stage-three-d.integration.test.ts runtime-player-main.test.ts stage3d-neutral.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

比較用の入力は次の手順で生成する。リポジトリ直下から最初のコマンドを実行し、続くコマンドは `apps/runtime-player/` で実行する。出力先は `tmp/chappy-w4-d/inputs/`。環境変数を指定しなければ通常の試験入力を使い、比較ファイルは書き換えない。

```powershell
node apps/soul/agent/scripts/replay-stage3d-gaze.mjs
Set-Location apps/runtime-player
$env:STAGE3D_NEUTRAL_REPLAY='1'
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts stage3d-neutral-replay.test.ts
Remove-Item Env:STAGE3D_NEUTRAL_REPLAY
```

- `stage3d-neutral-replay.test.ts` で実際のループバック WebSocket に視線を送り、Unity の承認応答を模擬して親の出力を30 fpsで記録した。3作品は姿勢を順に cinema-chin、cinema-lean、cinema-rest に限定し、仕草を除いて反応を比較する。`game-{0,1,2}.json` 各750枚のうち、視線値のあるフレームは624、750、498枚。
- 3分間は22本すべてを承認し、乱数の種を713に固定した。36秒ずつゲーム、相方、視聴者、単独、ゲームに移る。`continuous.json` と `continuous-context.json` 各5400枚に、cinema-rest、partner-closer、viewers-poise、sit-tall、screen-return の順で姿勢5回、一時仕草の選択9回、視線値1914枚を記録。ここで数えたのは親からの指定。Unityでの見え方と比較映像は [D](wave-4-d.md) の検証を参照。

## 2Dの合成と比較

- `models/two-d/mapping/screen-gaze.ts` と同ディレクトリの試験、`controllers/autonomous/control-channel/` の autonomous-neutral-motion、control-channel-overlay-store、motion-lane、speech-motion-playback、speech-motion-state が対象。瞳160 ms・顔340 msの遅れをつけ、各軸の片側の可動範囲に対して瞳の左右76%・上下72%、顔の左右16%・上下12%を基準とする。顔が動いた分を瞳から差し引く。演技・仕草や直接指定が頭・瞳を使う間は新しい反応を抑え、残差は55 msの時定数で収束させる。
- 2D担当が実モデルで3作品を比較した。同じ乱数、game / normal / neither、同じ生理動作と姿勢で OFF・ON 各750枚を調べ、差は4軸に限られた。[比較用の手順と撮影スクリプト](../../../../../experiments/chappy-stage3d-motion/product/gaze-2d/README.md)で従来の描画ライブラリを使用し、再生成した graph と template が旧データと一致することを確認した。
- `tmp/chappy-w4-d/inputs/2d-{0,1,2}.mp4` は左が OFF、右が ON。2D担当が全3本を ffprobe で照合した。いずれも1248×660、30 fps、25秒、750枚、無音。順に20.33秒、10.13秒、23.33秒を抜き取って映像を確認した。瞳と顔の最初の変化は0始まりのフレーム番号で順に32→38、5→11、77→83。収録には W0 の描画環境を使用し、再生成した環境での再収録は行っていない。
- `apps/runtime-player/` で以下の8ファイル128件、4ファイル42件と型検査が成功。後者は制限環境で履歴保存が EPERM となったため通常環境で再試験した。親の試験と一部重複する。

```powershell
$env:SCREEN_GAZE_INPUTS = (Resolve-Path ../../tmp/chappy-w4-d/inputs).Path
$env:NEUTRAL_MOTION_MODEL_JSON = 'C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts screen-gaze-comparison.test.ts screen-gaze.test.ts autonomous-neutral-motion.test.ts autonomous-neutral-integration.test.ts control-channel-overlay-store.test.ts neutral-motion-library.test.ts input-subsystem.test.ts channel-gaze-state.test.ts
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts speech-motion-distribution.test.ts speech-sentence-motion-integration.test.ts speech-motion-assets.test.ts autonomous-frame-heart.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

A の確認は入力と合成、2Dの比較映像、3Dの比較用データに限る。実際の配信、VC、OBS 受信は試験していない。
