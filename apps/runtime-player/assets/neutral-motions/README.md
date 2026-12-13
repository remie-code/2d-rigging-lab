# 自律 Player の姿勢と仕草

このディレクトリは配布元。1ファイルに1件の仕草とその選択条件をまとめる。制作・試験の例は [相方に向いて落ち着く姿勢](../../src/main/control-channel/fixtures/neutral-motions/settle.json) と [一時的な目配せ](../../src/main/control-channel/fixtures/neutral-motions/glance.json)。この2件は試験用で、配布する作品には含めない。

## 初期作品の使い分け

[試作の A・B・C](../../../../discussion/ai-cohost/experiments/neutral-continuity.md) をチャッピー r844 用に分けた。1本の発話演技から異なる姿勢に移れる。感情の余韻は再生中の表情、顔の向きや動きから受け取る。仕草が笑ったり驚いたりする表情を新たに指定することはない。

| 場面 | 持続する姿勢 | 一時的な動き |
|---|---|---|
| 画面に集中 | [screen-return](screen-return.json) は視線が先に戻り胴が少し遅れる。[screen-read](screen-read.json) は下の行へ寄り、[sit-tall](sit-tall.json) は背筋を起こす | [follow-line](follow-line.json) で行を追う。[near-focus](near-focus.json) で視線と顎を順に下げる |
| 相方の話・掛け合い | [partner-listen](partner-listen.json) は首をかしげ、[partner-closer](partner-closer.json) は相方に寄る。[partner-aside](partner-aside.json) は向きを浅くし直前の傾きを残す | [glance-game](glance-game.json) で画面を確認。[chin-dip](chin-dip.json) は既存の [receive](../speech-motions/receive.json) の顎と瞬きの間を使った小さな動き |
| コメントを見る | [viewers-greet](viewers-greet.json) は目を上げて顔が追う。[viewers-follow](viewers-follow.json) は続きを読み、[viewers-poise](viewers-poise.json) は背を引く | 画面を見ているときと同じ短い視線移動を上向きの姿勢に重ねる |
| 待つ・緊張がほどける | [quiet-rest](quiet-rest.json) は視線を手元に置く。[unwind](unwind.json) は試作の待機を引き継ぎ、[change-sides](change-sides.json) は目を閉じてから重心を移す | [look-up](look-up.json) で少し見上げて戻る。[long-exhale](long-exhale.json) は [brief-relief](../speech-motions/brief-relief.json) の息を抜く間を借りる |

相方以外を見ながら会話しているときには [glance-partner](glance-partner.json) で一時的に目をやれる。集中時はこの目配せや長い息抜きを避ける。単独時の `none / normal / neither` には正面近くの姿勢を複数用意した。表は作例で、正確な適合条件は各 JSON の `when` と `multipliers` にある。

## 配置と更新

1. 配布する JSON だけを対象の Player が使う `<userData>/neutral-motions/` 直下にコピーする。スロット指定時の `userData` は切り替え後のディレクトリ。発話演技の `speech-motions` と同じ階層に置く。通常版と portable の指定方法は共通。
2. 追加・編集・削除は配置先で行い、Player を再起動する。実行中の読み込み結果は変わらない。再ビルドは不要。起動時にディレクトリや削除したファイルを自動で補充する処理はない。
3. 読み込み診断の `Neutral motion assets` で絶対パスを確認する。読めないディレクトリや有効な定義がない場合の候補は0件。直下の通常ファイルのうち拡張子が `.json` のものだけを調べる。誤った定義はファイル名と理由を報告して除く。有効な ID を読めたファイル同士の ID 重複は、不正な定義を含む場合も該当分をすべて除く。

## 定義 v1

| 必須項目 | 内容 |
|---|---|
| `version` | 数値の `1` |
| `id` | ファイル名と独立した仕草 ID。半角英数字で始まる英数字・ハイフン・下線の1〜96文字。`none` と `Object.prototype` のプロパティ名は予約済み |
| `description` | 制作者向けの説明。空白だけの文字列は不可、1000文字まで |
| `mode` | `sustained` は到達した姿勢に落ち着く。`temporary` は一時的な動きから下にある姿勢へ戻る |
| `clip` | [既存クリップの形式](../../../../discussion/ai-cohost/implementation/waves/external-motion-assets/wave1-contract.md#演技とクリップ)。`durationMs` は1〜10000の整数。`hold.ms` は0〜30000の整数。`hold.untilSpeechEnd: true` は指定できない |
| `weight` | 基本の相対重み。0〜1000000の有限値。0 で選択対象から外せる |
| `cooldownMs` | 同じ ID を再び選ぶまでの休止時間。ミリ秒単位の非負の安全な整数 |

任意項目の `axes` は `clip.tracks` にあるモデル ID、`stageAxes` は `clip.stage` にある軸名から、接続方式への対応表。指定できる値は `target`（キーの値を到達先とする）と `relative`（直前の姿勢へ先頭キーからの変位を重ねる。Stage の倍率は比率を使う）。省略した軸は再生側の既定の接続に従う。毎回同じ姿勢に落ち着かせたい軸には `target` を明示する。`fixed` は固定値専用で、軸の接続方式は指定できない。

任意項目の `when` と `multipliers` には、次の3軸のうち必要なものだけ指定する。

| 軸 | 値 |
|---|---|
| `attention` | `game` / `partner` / `viewers` / `none` |
| `focus` | `focused` / `normal` / `relaxed` |
| `participation` | `listening` / `speaking` / `neither` |

- `when` の各軸は許可する値の配列。軸内のいずれかに該当し、指定した全軸で条件を満たす場合だけ候補になる。重複した値、空の配列は不可。
- `multipliers` の各軸は状態値から倍率（0〜1000000の有限値）への対応表。指定のない倍率は1。たとえば相方向きの試験例で `partner`・`focused`・`listening` のとき、重みは 2 × 2 × 0.25 × 1.5 = 1.5。条件外や倍率0なら重みは0。
- 空の条件表・倍率表や未知の項目は不可。条件や倍率が不要なら項目ごと省く。

## 制作と見直し

1. 近い作品を別ファイルに複製し、固有の `id` と動きの説明を付ける。視線、頭、胴の順に動く例は `screen-return`。最初のキーは各軸とも 0 ms に置く。`preserve-clock` の `target` で顔を向けるときは、先頭の次のキーに到達時刻を置く。途中の短い同値キーで急に向き直ることがある。左右の視線はこの例のように接続方式を省くと、再生側が顔の向きに応じて先行する量を調整する。
2. 今の姿勢を残す軸は `relative`。一時動作は先頭値付近へ自分で戻し、最後の 400 ms の解放に大きな動きを残さない。Stage の上下は差、倍率は比率で変わる。相対移動を続けると基準が共有される。例では座り直しの `unwind` は顔左右と視線を目標にし、顎・首・胴・上下・倍率は相対で受ける。相方を向く前後、身体を起こす途中、発話の自然終了直後で見比べる。
3. 持続姿勢では顔・胴・視線・Stage が残る。視線を指定すると終点が残り、その軸の生理的な視線移動は上書きされる。瞬きや小さな目の動きを含め、数十秒待って凝視に見えないかを確認する。まぶたと眉は動作後に解放される。必要な瞬きだけ左右の開度をトラックで入れ、口パク用の軸は触らない。
4. 重みは同じモード内の相対値。たとえば `screen-read` は画面に集中して無言なら 2.25、話していればその 0.45 倍になる。基本姿勢には休止 0 の候補を残し、特徴的な座り直しや目配せは間を空ける。実際の間隔は Player の静止・繰り返し抑制にも左右される。重みを変えたら三軸の全組み合わせ、発話で中断した直後、単独時の候補を見直す。

[自律ループ](../../src/main/control-channel/autonomous-neutral-motion.ts) は持続姿勢を交代する直前に `releaseNeutral(now)` を呼ぶ。次の姿勢は同じ時刻の表示値から始まり、省かれた軸は 400 ms かけて解放される。再生クラスの `startNeutral` だけを直接続けると、省かれた軸に前の姿勢が残る場合がある。初期作品の持続姿勢は全件に顔・胴の向きと視線の終点がある。

## Player からの利用と検証

[ローダー](../../src/main/control-channel/neutral-motion-assets.ts) の `loadNeutralMotionSnapshot(userData, report)` で起動時に読み、返った `motions` を使用する。モデル切り替えやマッピング変更を考慮し、再生候補は `speechMotionModelIssue(asset.clip, parameters, slots)` が `null` のものに限る。書き込み可能なパラメータ・値域・指定された既定値と口パク用の割り当てを検査する。`neutralMotionWeight(asset, context)` は条件と倍率を計算する。休止時間・繰り返し・動かない時間の判断は Player が行う。選んだ定義はそのまま再生入力に渡せる。

隔離試験では [試験データのディレクトリ](../../src/main/control-channel/fixtures/neutral-motions/) を一時プロファイルの `neutral-motions` としてコピーする。配布候補の検証時はこの配布元の JSON を同じ手順でコピーし、診断にエラーがなく、全 ID が読み込まれることと対象モデルへの適合を確認する。[自動試験](../../src/main/control-channel/neutral-motion-assets.test.ts) は次のコマンドで実行できる。

```powershell
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts src/main/control-channel/neutral-motion-assets.test.ts src/main/control-channel/neutral-motion-library.test.ts
```

[作品の試験](../../src/main/control-channel/neutral-motion-library.test.ts) は r844 で使用する軸と値域を持ち、各作品の再生、目配せの復帰、笑いからの接続を確認する。実モデルでも検査するときは実行前に `$env:NEUTRAL_MOTION_MODEL_JSON` に対象の書き出し先 `runtime/model.json` の絶対パスを設定する。未設定時は実ファイルの検査だけを省く。ローカルでの [映像の再現と観察箇所](../../../../tmp/speech-motion/neutral-wave-2c/README.md) も参照。
