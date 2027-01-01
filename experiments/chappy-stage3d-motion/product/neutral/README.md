# W4 待機の12姿勢と7つの仕草

[2Dの19本](../../../../apps/runtime-player/assets/neutral-motions/)と同じID・説明・選出条件・尺で、[3Dの待機](../../../../apps/runtime-player/assets/stage3d-motions/neutral/)を制作した。[映画館版の3姿勢](../cinema/README.md)はゲーム専用の追加候補で、ここでの再生成対象からは外す。

## 再生成と検証

Node.js 24.19.0で確認。リポジトリ直下から実行する。外部モデルやUnityは不要。

```powershell
node experiments/chappy-stage3d-motion/product/neutral/build.mjs
node experiments/chappy-stage3d-motion/product/neutral/verify.mjs
node experiments/chappy-stage3d-motion/product/cinema/verify.mjs
```

最初のコマンドが19ファイルを更新する。別のディレクトリで生成結果だけを確認するには末尾に出力先を指定する。2行目は配布元を再生成結果と比較し、製品の[2D](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/neutral-motion-assets.ts)と[3D](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/stage3d-motion-assets.ts)のローダーを通す。脚・指・視線・右手接触・瞬き・口角が使えるモデルの能力をテストから渡す。

配信とDiscordを模した別接続に、注視先4通り、集中度3通り、会話への参加3通りを渡す。各候補の重み区間の中央を乱数として、[製品の選出処理](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/stage3d-neutral.ts)で全候補を1つずつ引く。19本の重みが2Dと一致し、画面を見るときだけ映画館3本が加わる。72条件で計610回の選択と、切断中の単独待機を確認した。実会場への接続、モデルの実際の接触や見た目はこの試験の対象外。

## 動きの組み立て

[poses.mjs](poses.mjs)の値は基準姿勢からの到達点。[gestures.mjs](gestures.mjs)の値は再生中の姿勢に重ねる量で、先頭と終端は回転が恒等、他の差分がゼロになる。[build.mjs](build.mjs)で時刻、各部の角度、腰の移動量を読み、[StillPose](../../Stay.cs)と同じ向きに変換する。肩は胸に乗せ、前腕と手は左右で異なる揺り戻しを付ける。首は胸から頭へ43%追従。指24役は[W3の前傾](../../../../apps/runtime-player/assets/stage3d-motions/speech/game-curiosity-v1.json)の最初の局所回転から各指の軸を採り、握りの強さを変える。腰は35-liteの基準身長で割る。周期的な呼吸は使わない。

| 場面 | 演出 |
|---|---|
| 相方 | partner-listen は目が相方を迎えてから顔を向け、胸、腰が遅れて回る。partner-closer は相方側に乗り出す。partner-aside は胸の旋回を抑え、首の傾きを残す。glance-game は胸の向きを保って画面を見返し、glance-partner は先に目が戻る。 |
| コメント | viewers-greet は顎を上げてから引く。viewers-follow は上の行を傾きながら追う。viewers-poise は少し後ろに重心を預ける。 |
| 読み取り | screen-return は目が戻っても上体に相方の向きを残す。screen-read は行を移るとき少し前へ寄る。sit-tall は背筋を伸ばし重心を移す。follow-line と near-focus は目線に遅れて顎が追う。 |
| 休止と相づち | quiet-rest は目を手元に下げる。change-sides は閉眼中に背中を起こしてから重心を移す。unwind は目を閉じて体を引き、見上げて落ち着く。look-up は一時的に見上げる。chin-dip は短くうなずき、long-exhale は一度だけ肩を上げ、長い瞬きとともに力を抜く。 |

視線と閉眼の時刻は2D原本から採る。[振り向きB](../../Turn.cs)では相方側が正のY回転なので、左右の視線は符号を反転し、量を1.15倍にした。注視の瞬間は `gaze.weight` を上げ、目が落ち着くと0に戻して画面反射を許す。即興の仕草で顎の拘束を解かない。口形・表情の演技や録画由来の反射は含めない。

相方に向いた姿勢同士の移行では、古い姿勢との差が早く消えると顔がいったん正面に戻る。3本の引き継ぎ時間を部位ごとに合わせた。試験は画面反射を除き、[製品側](../../../../apps/player-3d/Unity/Assets/Stage/Motion/Autonomous/AutonomousBody.cs)と同じ角度差の減衰を使って6通りの移行を頭の各キー時刻で評価する。両端の浅い方からさらに3度を超えて正面へ戻らないことを確認する。
