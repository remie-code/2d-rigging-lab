# Wave 2C　会話と待機をつなぐ姿勢と仕草

[合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に沿い、チャッピー r844 用の持続姿勢12件と一時動作7件を[配布元](../../../../../apps/runtime-player/assets/neutral-motions/README.md)に追加した。試作の A・B・C と既存演技の間を活かし、姿勢を変えても笑いや驚きの表情は指定し直さない。発話演技の終端の向き、傾きと動きを受け継ぐ。

[独立レビュー](../../reviews/contextual-neutral-motion/wave-2c-review.md)は第1巡で合格。レビュー担当が実モデル検査を含む49試験と型検査を再実行し、最終映像7本から独立抽出した200コマを確認した。

## 作品と配布

配布元の README に全 ID、場面別の使い分け、方式③での目標と相対変位、休止と重み、追加・配置・確認方法をまとめた。配布先は実効 `userData` の `neutral-motions` 直下。JSON のみ配置して Player を再起動する。今回の検証では一時プロファイルにだけ配置した。モデル、既存52本、実運用環境、既存の `debug.log` に変更はない。

[2A の選択](wave-2a-completion.md)に合わせ、単独時の `none / normal / neither` を含む[全36状態](../../../../../tmp/speech-motion/neutral-wave-2c/weights.json)で、休止判定前に持続と一時の各3件以上が適合し、持続は休止0の候補を確保した。重みは同じモード内の比率。たとえば、画面に集中しながら相方を聞くとき、画面の前へ寄る姿勢は選べるが、相方へ向き直る姿勢や大きな目配せは選ばない。

## 実モデルで見た動き

[比較映像](../../../../../tmp/speech-motion/neutral-wave-2c/comparison.mp4) は左から A、B、C。製品の再生結果を40 fpsで描画した。5.50秒で同じ笑い #19 の余韻から姿勢へ移る。作品を短時間で見比べるため、仕草の順番と開始時刻は指定した。

| 映像 | 見どころ |
|---|---|
| [A　ゲーム](../../../../../tmp/speech-motion/neutral-wave-2c/game.mp4) | 視線が先に画面へ戻る。6.70秒の顔は−1.33°、胴はまだ相方側へ−2.75°。 |
| [B　相方](../../../../../tmp/speech-motion/neutral-wave-2c/partner.mp4) | 6.70秒の顔は−21.75°。22秒から画面を確かめるとき、初稿では首がさらに傾いた。首を起こし、目と顔の移動を広げ、胴は相方に向けたままにした。 |
| [C　待機](../../../../../tmp/speech-motion/neutral-wave-2c/rest.mp4) | 力を抜いて体を沈め、15秒で少し見上げて戻る。26.80秒に目を閉じて座り直す。 |
| [コメント](../../../../../tmp/speech-motion/neutral-wave-2c/chat.mp4) | 視聴者へ目を上げてから顔が追う。22.40秒から息を長く吐く。 |
| [微笑み](../../../../../tmp/speech-motion/neutral-wave-2c/smile.mp4)・[驚き](../../../../../tmp/speech-motion/neutral-wave-2c/recoil.mp4) | 8.475秒の #21 は傾聴から正面を経ずに微笑む。8.05秒の #34 は座り直す途中の開きかけた目から続く。 |

## 1A に差し戻した笑い終わりの向き

[生成スクリプト](../../../../../tmp/speech-motion/neutral-wave-2c/generate.cjs) の `run` 冒頭で r844 の初期顔左右を −2、−0.03、−0.001、0、+0.001、+0.03、+2° として #19 を0 msから再生した。基底の顔左右を0°にし、25 msごとに採取。4,600 msで `end(4595)` を呼び、割り込ませない。全例4,500 msで−16.00°だったのに、[修正前](../../../../../tmp/speech-motion/neutral-wave-2c/laughter-yaw-before-1a.json)は5,500 msの角度が初期値の符号で−13.44°と−5.36°に分かれた。[1A](wave-1a-completion.md) が余韻の強さを連続化し、[修正後](../../../../../tmp/speech-motion/neutral-wave-2c/laughter-yaw.json)は初期値±0.001°の差が5,500 msで0.000001°未満になった。値の変わった A・B・C と驚きの4本は再描画し、微笑みとコメントは入力が全コマ一致した。

## 検証と次の担当へ

[作品の試験](../../../../../apps/runtime-player/src/main/control-channel/neutral-motion-library.test.ts) を追加。実モデルの書き込み可能な37軸と自動マッピングで適合を確認した。制作担当の関連3ファイル34件と Player 型検査が合格。リポジトリ直下からの再現例。

```powershell
$env:NEUTRAL_MOTION_MODEL_JSON='C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
Set-Location apps/runtime-player
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/control-channel/neutral-motion-library.test.ts src/main/control-channel/neutral-motion-assets.test.ts src/main/control-channel/contextual-motion.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

[映像の生成・再検証と3Bへの手順](../../../../../tmp/speech-motion/neutral-wave-2c/README.md) に、製品の自律ループから連続映像へ渡す入力形式と描画手順を残した。個別6本の6,640フレームは、1A の直接再生でも、2A と同じく持続交代直前に同時刻の `releaseNeutral` を入れても、描画入力とバイト単位で一致した。比較を含む7本の8,000フレームを全復号した。

持続中は指定した視線が終点に残り、閉眼時には弱まる。3B ではゲーム集中時の長い沈黙で目が止まって見えないか、視聴者を見上げる時間、振り向きの繰り返しと間を実際の自律選択で見る。Channel と再起動による追加の統合確認は3A、実配信・VC は最後の本人確認に残す。
