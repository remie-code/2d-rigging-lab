# W4 D　チャッピーの待機姿勢と画面を眺める仕草

[W3の本人確認後の計画](../../orchestration/chappy-stage3d-wave-plan.md)と[映画館版の合意](../../../architecture/stage3d-neutral-gaze.md)に従い、3Dの待機を制作する。通常の待機、映画館版、比較撮影、ページと動画合成は別々のGnomeが担当した。制作の採取と撮影はUnity、2D側の撮影、ビルドとの重複を避ける。

## 何を演技に残すか

- [既存2Dの待機](../../../../../apps/runtime-player/assets/neutral-motions/)に合わせる19本は同じIDと出現条件を持たせ、[3Dの専用資産](../../../../../apps/runtime-player/assets/stage3d-motions/neutral/)に置く。姿勢は終点で待ち、ランダムに選ばれた一時的な仕草を相対差として重ねる。呼吸に見える周期的な上下動を加えない。
- 映画館版は画面を見ている間だけの持続姿勢3本。旧[Stay](../../../../../experiments/chappy-stage3d-motion/Stay.cs)と[ScreenFilm](../../../../../experiments/chappy-stage3d-motion/ScreenFilm.cs)・[AudienceFilm](../../../../../experiments/chappy-stage3d-motion/AudienceFilm.cs)から、前傾で首が先に起きる動き、頭を持ち上げたときの手首、肩の脱力と重心移動などを採る。各録画の変化位置や反射は演技のキーに含めない。
- [Cの視線判定](wave-4-c.md)が旧試作と同じ16×9の区画スコアを100 msごとに読み、[Aの親](wave-4-a.md)が時刻別の視線と待機を供給する。[BのUnity](wave-4-b.md)で演技と同じ再生処理を通す。3作品の比較では姿勢を固定して仕草の抽選を止め、連続再生では姿勢と仕草を親が選ぶ。

## 制作と照合

- [通常の待機](../../../../../experiments/chappy-stage3d-motion/product/neutral/)は持続12本、一時仕草7本の計15,480キー。2Dの目・瞬きの時刻を使い、腰から指までを3D用に制作した。相方を見る姿勢を続けたときに顔が一旦正面に戻るのを抑えるため、この3本の部位別の移行時間を調整した。`node experiments/chappy-stage3d-motion/product/neutral/verify.mjs` が成功。映画館3本を含め、配信・Discordを模した2接続で、注視先4通り、集中度3通り、会話への参加状態3通りを組み合わせた計72条件・610候補と単独待機を確認した。
- [映画館版](../../../../../experiments/chappy-stage3d-motion/product/cinema/README.md)は3本・6,453キー。`node experiments/chappy-stage3d-motion/product/cinema/verify.mjs tmp/chappy-w4-d` で2,253標本を照合。演技の調整後、キー削減による最大差は回転0.008001°、腰0.01604 mm。W3の校正を使用し、右手は3.10〜4.12秒で顎へ近づき、25秒以後も終端の姿勢を保つ。旧版の頭の反射量は作品ごとに0.22倍、1倍、0.68倍。製品では右手の接触重みに応じて変わり、顎に手を添える間に1倍から0.376倍まで下がる。前傾と腕を下ろす姿勢では1倍。

## 視線比較の条件

各25秒、30 fpsで750フレーム。[保全した区画スコア](../../../../../experiments/chappy-stage3d-motion/gaze/)と録画は[元試作](../../../experiments/stage3d-neutral-gaze.md)と同じ時刻を使う。反応した方向は理解した対象や人間の視線を示すものではない。

| 作品 | 録画先頭から | 3D姿勢 | 旧採用回数 | 正面側 / 横側の角度 |
|---|---:|---|---:|---|
| アークナイツ | 24秒 | 顎に手を添える cinema-chin | 11 | −29° / 45° |
| エルデンリング | 94秒 | 身を乗り出す cinema-lean | 19 | 0° / 74° |
| エンドフィールド | 198秒 | 腕を下ろす cinema-rest | 9 | 0° / 74° |

旧版の正面と横を合計4,500枚再撮影。3作品の採用39点は旧版と製品判定で時刻と座標が一致した。比較に使う入力は `tmp/chappy-w4-d/inputs/` の `gaze-0〜2.json`（判定）、`game-0〜2.json`（親のフレーム）、`continuous.json` と `continuous-context.json`（連続再生と文脈）に保存。

## 収録と見どころ

ローカルの `tmp/chappy-w4-d/review/index.html` で各作品の3D正面・側面、2D視線連動OFF・ON、3分間の連続待機を選べる。ゲームを非表示にしてチャッピーだけに注目することもできる。ゲーム映像は既存の10 fpsの録画で、配信画面に重なったアバターの一部も映る。録画やモデル、生成した映像をGitに含めない。[比較撮影](../../../../../experiments/chappy-stage3d-motion/product/neutral-capture/README.md)と[動画・ページ](../../../../../experiments/chappy-stage3d-motion/product/neutral-page/README.md)の手順を参照。

- アークナイツの6秒。初回は正面側で右人差し指が頬から離れていた。旧版とW3の共通校正では手首の目標位置が違うため、W4のこの姿勢だけ上腕から手首までの角度を調整し、頭への追従を0.8にした。録画の特定フレームに合わせた補正は入れない。W3の演技とモデル校正を維持した。
- エルデンリングの8.10秒を側面で見ると、前傾したまま顎と瞳を上げている。エンドフィールドの14.40秒には、旧版と製品で顔の振れ幅に差が出る。2Dのアークナイツは11.30秒から12秒にかけて、瞳が先に動いて顔が追う。
- 連続映像は親の選出を再現した5,400フレーム。36秒ごとにゲーム、相方、視聴者、指定なし、ゲームへ移り、9回の仕草が始まった。全フレームで親とUnityの姿勢・仕草を照合した。画面入力と演技の注視優先度1が重なった51フレームは反射がゼロ。配信・Discordの実会場を3分間収録したものではない。

## 最終版の検証

`python -X utf8 experiments/chappy-stage3d-motion/product/neutral-capture/verify.py tmp/chappy-w4-d --chin-take chin-final` で確認した。アークナイツは最初の撮影を残し、製品版の正面と横を25秒とも撮り直した。使用時の承認一覧と配布元22本、校正のハッシュが一致した。3作品の初回入力から5フレーム後に反射が始まった。顎の追従重みは124フレームから626フレームにわたり0.8。手首の計算目標との差は最大0.1332 mm、全場面の足首のずれは最大0.5260 mm。どちらも骨を測った値で、皮膚や靴底の接触距離は未計測。

Unityの制作Prefabと製品の再生処理を使った定刻撮影で、親の試験から得た入力をオフラインで再生した。親子間の実時間遅延、実会場・OBSの動作、別体格での見え方は対象外。2Dの撮影条件は[Aの記録](wave-4-a.md)に記載した。
