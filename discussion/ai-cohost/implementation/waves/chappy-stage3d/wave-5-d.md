# W5 D　発話演技52本の製品化と旧試作の比較

[計画](../../orchestration/chappy-stage3d-wave-plan.md)の全数移植を担当。旧試作に個別のコードがあった苦笑4本を含め、演技の制作は同じGnomeが担当した。意味と注視先の対応、撮影、比較ページはそれぞれ別のGnomeが担当。親から実機までの通し試験は[E](wave-5-e.md)、モデルの能力と共通再生は[B](wave-5-b.md)に分けた。

## 演技と注視先

- [2Dの採用一覧と旧試作の対応](../../../../../experiments/chappy-stage3d-motion/catalog/README.md)を使い、[44演技の意味](../../../../../apps/runtime-player/assets/performances/)と[3Dの参照](../../../../../apps/runtime-player/assets/performance-bindings/3d/)を揃えた。演技と注視先の組み合わせは63組。うち11本は2種類の注視先で同じ動きを共有するため、比較する[3Dの発話データ](../../../../../apps/runtime-player/assets/stage3d-motions/speech/)は52本。2Dの演技は変更していない。
- [W3で確認した6本](wave-3-d.md)と35-liteのモデル調整を維持。10の振り向き、11の前傾、19の笑い、34の驚き、45の考え込みはW3で選んだ原本の演出と尺を使用した。47の首振りは発話試作の個別版と同じ。
- [残り46本の制作](../../../../../experiments/chappy-stage3d-motion/product/library-author/README.md)では、共通の旧試作43本と苦笑の個別版48・49・50を40 Hzで採取した。入口は0 msで、部位ごとの移行速度はW3の同系統の演技に合わせた。個別の演出処理は制作時だけに使い、再生には共通の時系列データを渡す。口形と輪郭は発話の入力から合成する。

## 同じ時刻で見比べる

ローカルの `tmp/chappy-w5-d/review/index.html` で旧試作と製品を比較する。[撮影](../../../../../experiments/chappy-stage3d-motion/product/library-capture/README.md)と[ページの再生成](../../../../../experiments/chappy-stage3d-motion/product/library-page/README.md)を分けた。私的モデル、連番画像と動画はリポジトリには含めない。

- 演技名、番号、ID、種類、注視先で絞り込み、時刻つきのボタンで見どころに止める。正面・側面90度・全身を同じ時刻に切り替え、矢印キーで25 msずつ前後できる。絞り込んだ演技の連続再生にも対応。
- 旧発話試作47本は旧入力を照合して保存原画を使用。上記の5本はW3の原本で単体を撮り直した。旧版に合わせて口形を両版に与え、10と45では全編の母音入力が0。比較は無音で、実音声との同期は含まない。
- 35-liteを隔離したUnity 2022.3.22f1で使い、製品の `StageAutonomous` に各演技の初めで `begin` と `play` を送った。2対象で共有する11本は先頭のゲームを指定した。比較は1本ずつで、割り込みは[W3の比較](wave-3-d.md)で確認できる。
- 正面01の約2秒で首の傾きと視線、側面10で振り向き、全身19の2.80秒で笑い目と開口、腕を見比べた。製品では待機から動き出すため、冒頭に姿勢の差がある。側面22の0.425秒では製品の頭がわずかに高く、指先が旧版より下にある。
- 34の1.975秒は両版で目を見開き、腕を広げて身を引く。45の3.60秒は正面で顎に指が重なり、真横からは両版とも指先と顔の間に隙間が見える。苦笑の49は伏し目、50は笑い目になっている。

## 照合結果

- リポジトリ直下で `node experiments/chappy-stage3d-motion/catalog/product.mjs` が44定義・44参照・63組・52本の対応と尺を確認した。定義生成は不足していた78ファイルのみ追加、再実行時は0件。既存の笑いへの2対象の追加は別途反映した。
- `node experiments/chappy-stage3d-motion/product/author/verify.mjs` は既存6本の21,148キーに合格した。
- `node experiments/chappy-stage3d-motion/product/library-author/verify.mjs tmp/chappy-w5-d` で既存6本のハッシュと新規46本の116,244キーを照合した。旧9,772標本とキーからの再計算値の最大差は回転0.00803度、腰0.0162 mm、表情・視線0.000301以内。38の瞬きと笑い目が重なる9標本も含む。これらはキー削減時の誤差で、実際の再生では待機からの引き継ぎや瞬きが加わる。
- `python -B -X utf8 experiments/chappy-stage3d-motion/product/library-capture/verify.py tmp/chappy-w5-d` は52本の両版各11,744フレーム、3画角で計70,464枚に合格。製品コード28ファイルと撮影時のコピーは `STAGE_HOST` 定義を除いて一致した。全時刻で口形・時刻・形状を照合し、38の閉眼が重なる9コマは旧版と瞬き・笑い目の差が0.0002未満だった。
- `tmp/chappy-w5-d/frames/NN/product/trace.jsonl` で足首と目標のずれは最大0.612 mm（19の9コマ目、0始まり）。45の右手首と目標のずれは最大0.357 mm、重み1の保持中100コマでは最大0.207 mm。どちらも骨位置の測定で、靴底や指の表面の接触は測っていない。
- ffprobeで156本の動画を検査。`node experiments/chappy-stage3d-motion/product/library-page/verify.mjs tmp/chappy-w5-d` はChromeで156本の見どころ・1コマ先・元の表示時刻、検索、絞り込み、低速、連続再生と画面幅を確認した。`tmp/chappy-w5-d/encode/` に確認用の原寸画像156枚、一覧21枚、Chromeの画面30枚と `verify.log` がある。

[独立審査の記録](../../reviews/chappy-stage3d/wave-5-d.md)
