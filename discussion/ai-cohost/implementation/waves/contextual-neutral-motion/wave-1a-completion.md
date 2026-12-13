# Wave 1A　演技と姿勢を部位ごとにつなぐ

[合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に沿い、方式③を自律 Player の再生処理に入れた。笑い #19 は最後のキーで正面に戻る指定を持っている。実モデルで最後まで再生したところ、5.50 秒でまだ顔が相方側に約13度向いており、そのまま傾聴に移れた。

[独立レビュー](../../reviews/contextual-neutral-motion/wave-1a-review.md)は映像を含め第3巡で合格。独立試験は9ファイル171件と型検査が通った。第2巡までに保持時間中のまぶた・眉の解放と、固定開眼で視線を指定しない場合の引き継ぎを修正した。その後、2C の制作中に余韻の段差が見つかり、第3巡で接続曲線と試験を更新した。

## 第3巡　開始時の向きによる余韻の段差

笑い #19 の開始時に顔左右が−0.001度、0度、＋0.001度の場合、4.50秒時点はどれも−16度だった。従来は開始時に正面のどちら側を向いていたかで終盤の戻し方が二通りに分かれ、5.50秒時点では−13.44度と−5.36度になっていた。[修正前](../../../../../tmp/speech-motion/neutral-wave-2c/laughter-yaw-before-1a.json)と[修正後](../../../../../tmp/speech-motion/neutral-wave-2c/laughter-yaw.json)を同じ条件で比較した。

演技終盤の向きと同じ側や正面では余韻を保つ。反対側を向いて始まるときは、既定値からその側の可動域の1/8までの間で、終盤に戻す量を滑らかに増やす。1/8 は今回の調整値で、演技名や左右を固定しない。修正後の5.50秒時点は3条件とも約−13.437度。＋2度からなら約−9.090度、＋3.75度からなら約−5.356度となる。既定値が0以外のモデル、左右を反転した動き、Stage の上下と倍率も試験した。追加4件は修正前にすべて失敗し、修正後に合格した。

2A の再試験で自律選択15件、実配線3件、演技連続性19件と型検査が合格した。2C では制作映像6本のうちゲーム・相方・休憩・驚きの4本を再描画し、全6本の6,640入力フレームが製品出力と一致した。

1A は[変更のあった11ケース](../../../../../tmp/speech-motion/neutral-wave-1a/round3-delta.json)を再描画し、待機を除く映像4本を更新した。微笑みの A では7.8秒になっても相方を向いており、そこから画面に戻る。驚きの C 21秒条件では、8.25秒の終端で首の傾きが少し残る。[微笑みの解放](../../../../../tmp/speech-motion/neutral-wave-1a/smile-release.jpg)と[驚きの解放](../../../../../tmp/speech-motion/neutral-wave-1a/surprise-release.jpg)に時系列の抜粋がある。全16ケースの描画入力、5本の復号と割り込み条件を再検証した。

## 2A　自律 Player から使う

[SpeechMotionState](../../../../../apps/runtime-player/src/main/control-channel/speech-motion-state.ts) と [SpeechMotionPlayback](../../../../../apps/runtime-player/src/main/control-channel/speech-motion-playback.ts) に同じ四つの操作を用意した。自律ループでは既存の `RuntimePlayerControlChannelOverlayStore` が発話演技に使う `#motion` と一つの状態を共有する。時刻は絶対時刻のミリ秒で統一し、毎フレーム、既存の経路から生理動作と Channel を解決した基底、Stage の4軸を渡す。サンプルの間隔が空いたときは古い速度を使わない。

| 操作 | 運転時の扱い |
|---|---|
| `isSpeechMotionActive(nowMs)` | 発話演技の再生・保持中。自律側はその間、新しい仕草の開始を待つ。解放中は false になり、余韻から次へ移れる。 |
| `isNeutralMotionActive(nowMs)` | 仕草の動作・保持中。持続姿勢で落ち着いた後と、一時動作の解放中は false。 |
| `startNeutral(asset, nowMs, parameters)` | [1B の候補](wave-1b-completion.md)を変換せず渡す。現在の `createDirectTargetCandidates(payload)` とスロットを使い、事前に `speechMotionModelIssue(asset.clip, parameters, slots)` でモデルと口の割当を検証する。明示的な呼出しで演技にも割り込めるため、自律側の優先判断が要る。 |
| `releaseNeutral(nowMs)` | 姿勢と一時動作をその時点から解放する。発話側の取消・切断は発話演技を解放する。場の解除時にどの姿勢を残すかは 2A で扱う。モデル交換時は既存の `clearAll()` → `clear()` で全層と履歴を即時破棄する。 |

発話の `begin` だけでは仕草を止めない。`play` の受理時に進行中の姿勢をその地点で止め、上に乗っていた一時動作を中断する。新しい演技の指定がない軸も、以前の演技の先のキーへ進まない。まぶたや眉の有限の保持は割り込み時点から400 msで解放する。口パクは基底から受け取り、視線は再生側が担当する軸に限り両まぶたの開度に合わせて弱める。固定開眼で新しい視線指定がない場合にも、直前に見えていた視線から戻す。単独の Stage Y 診断も同じ再生経路を通る。

## 2C　動きを作る

[軸ごとの合成](../../../../../apps/runtime-player/src/main/control-channel/motion-lane.ts)と[接続曲線](../../../../../apps/runtime-player/src/main/control-channel/motion-transition.ts)を分けた。各軸の持続姿勢に一時動作か発話演技が重なり、解放時はその下の姿勢または生理動作へ戻る。直近最大125 ms の表示値から向きと速さを求め、各軸で慣性、可動域の余裕、基底の動き、自然終了後の余韻の長さを変える。モデル情報を省略した発話演技の単体再生では従来のキー値を照合できる。見た目の判断には必ずモデルのパラメータ一覧を渡す。

- `axes` はモデルのトラック名、`stageAxes` は Stage の軸名に対して指定する。向きや落ち着く姿勢は `target`、現在の姿勢からの変化は `relative` を明示する。変化は先頭キーとの差で、倍率だけは先頭キーとの比。連続した相対移動では同じ基準を使って蓄積を抑える。
- 未指定の場合、`preserve-clock` かつ先頭が既定値の顔上下・傾き、胴体の角度、Stage 上下・倍率が相対移動。顔左右と視線は向きの差を扱い、Stage の横と奥行きも既定では到達先を持つ。明示した顔左右の到達時刻には先頭の次のキーが効く。長くかけて振り向く場合、冒頭に短い同値キーを置くと合流が早まる。
- `sustained` は顔・胴の角度、視線、Stage、ほかに `axes` で指定したトラックを保持する。眉・まぶた・`fixed` は動作と `hold.ms` の後に解放する。表情を保持したくない場合はその軸を `axes` に足さず、戻りのキーを入れる。`temporary` は動作と保持が終わると400 msで戻る。通常の明示解除も400 ms。
- `fixed` は即時指定。開きかけの目を引き継ぎたいときは開度をトラックで与えるか、まぶたを生理動作に任せる。試作の C の21秒では #34 と待機は開度0.772を引き継ぎ、#21 は固定指定どおり即座に1になる。

## 実モデルと試験

チャッピー r844、40 fps。姿勢は試作のキーと両まぶたの曲線を入力にした試験用クリップ。生理動作と口パクを基底に入れ、製品の再生出力を直接描画した。各映像の切替前後を連続コマでも観察した。[ローカルの手順と検証コード](../../../../../tmp/speech-motion/neutral-wave-1a/README.md)に入力と再生成方法がある。

| 映像 | 観察した条件 |
|---|---|
| [3姿勢](../../../../../tmp/speech-motion/neutral-wave-1a/postures.mp4) | 35秒。#19 の4.5秒で共通のもう一笑いに移り、A は画面、B は相方、C は力を抜く姿勢に分かれる。 |
| [自然終端](../../../../../tmp/speech-motion/neutral-wave-1a/natural-end.mp4) | 12秒。#19 の5.48秒の終端を待ち、5.50秒から B に移る。 |
| [微笑み](../../../../../tmp/speech-motion/neutral-wave-1a/smile.mp4)・[驚き](../../../../../tmp/speech-motion/neutral-wave-1a/surprise.mp4)・[待機](../../../../../tmp/speech-motion/neutral-wave-1a/wait.mp4) | 各12秒。左上から A、B、C の20秒と、右下に C の21秒。切替は映像の3秒。待機は8.2秒の動作の後も0.8秒観察した。 |

5本の計3,320フレームを復号し、16ケースの製品再生結果と描画入力をバイト単位で照合した。B から待機へ400 msで顔が正面に戻る点は、明示した目標の時刻に合わせるよう修正して再描画した。発話終了後の Stage の微小な残りは、既存の解放時間を維持して解消した。

実装側で [新規試験](../../../../../apps/runtime-player/src/main/control-channel/contextual-motion.test.ts) と既存試験の計6ファイル87件、Player 型検査が合格した。既存の履歴保存試験はハードリンクの制限があるため、一時プロファイルでサンドボックス外で実行した。以下は `apps/runtime-player` からの再現例。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/control-channel/contextual-motion.test.ts src/main/control-channel/speech-motion-assets.test.ts src/main/control-channel/speech-motion-distribution.test.ts src/main/control-channel/speech-stage-y.test.ts src/main/control-channel/speech-intent-motion-integration.test.ts src/main/role-composition/autonomous-frame-heart.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

自律選択、実際の状態通知との接続、初期作品の制作は Wave 2。全52本の実モデル条件での適合、長時間の連続運転と実配線は Wave 3 で確認する。実配信と VC の本人確認は未実施。運用プロファイル、モデル本体、既存の試作、既存の `debug.log` は変更していない。
