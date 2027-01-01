# W4 映画館の比較と連続待機の撮影

[映画館の制作](../cinema/README.md)で準備した35-liteの専用Unityプロジェクトを使う。W3の撮影先と分け、同じプロジェクトを複数のUnityから開かない。必要な素材は制作Prefab、22役・指30本のmanifest、校正、[待機の配布データ](../../../../apps/runtime-player/assets/stage3d-motions/neutral/)。Windows、Unity 2022.3.22f1、D3D11で実行する。

## 再現

リポジトリ直下で実行。視線と親側フレームの生成先は `tmp/chappy-w4-d/inputs` に固定されている。別の制作先を使う場合はこの4本の入力をその作業先の `inputs` にコピーする。カメラやマイクは使わない。

```powershell
$work = "$PWD/tmp/chappy-w4-d"
$shoot = 'experiments/chappy-stage3d-motion/product/neutral-capture'
& "$shoot/capture.ps1" -Work $work -Pass legacy
node apps/soul/agent/scripts/replay-stage3d-gaze.mjs
$previous = $env:STAGE3D_NEUTRAL_REPLAY
$env:STAGE3D_NEUTRAL_REPLAY = '1'
try {
    pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts src/main/controllers/autonomous/control-channel/stage3d-neutral-replay.test.ts
} finally {
    $env:STAGE3D_NEUTRAL_REPLAY = $previous
}
python -X utf8 "$shoot/verify.py" $work --before-product
& "$shoot/capture.ps1" -Work $work -Pass product
python -X utf8 "$shoot/verify.py" $work
```

撮影は旧版・製品版の順。製品版は `done` がある場面を省略する。入力や制作物・再生処理を変えた場合は新規作業先で撮り直す。別の待機データを使うときは `-Motions` と検証の `--motions` に `profiles` と `neutral` を含む親ディレクトリを指定する。画像とモデルはリポジトリに含めない。

## 比較内容

[旧版](Legacy.cs)は保全した16×9の観測値から[旧視線](../../gaze/run.py)を再生成してSHA-256を照合する。[AudienceFilm](../../AudienceFilm.cs)と[ScreenFilm](../../ScreenFilm.cs)の撮影をそのまま実行し、映画館版だけを `frames/game-N/legacy` に複製する。元の圧縮比較動画がある場合、`gaze/levels/cinema` 配下の `others/0front.mp4`、`front.mp4`、`others/2front.mp4` と各 `side.mp4` の上64pxを除いた右半分が対応する。

[製品版](Neutral.cs)は[親の再生試験](../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/stage3d-neutral-replay.test.ts)が出力した `neutral` と `gaze` をフレームごとに読み、epochも含めてそのまま渡す。[撮影用の接続処理](NeutralRunner.cs)は製品のStageAutonomous、StageAutonomousInbox、StageMotion、AutonomousDriverを利用する。ローカルの配布ファイルから承認一覧を作り、全待機IDと脚・接触・注視の能力を確認する。口形は閉じた状態、瞬きの乱数種は42。撮影前に1秒間空の入力で待機し、フレーム0から最初の姿勢と視線を適用する。親の選択とUnityでの描画の間はファイル再生で、実時間のIPCやOBSの試験は別に扱う。

各作品は750フレーム、全編30 fps。撮影条件は各作品の旧映画館版に揃えた。正面側は656×800、側面側は800×800。連続版は製品のみ、W3の配信画角720×864で5,400フレーム。撮影結果は `frames/<場面>/product` の下に `0000p.jpg`、側面は `0000s.jpg` の連番で保存し、[比較ページ](../neutral-page/render.py)へ渡す。

|場面|持続姿勢|正面側 / 側面側|注視先の数|
|---|---|---|---|
|game-0 アークナイツ|cinema-chin|−29° / 45°|11|
|game-1 エルデンリング|cinema-lean|0° / 74°|19|
|game-2 エンドフィールド|cinema-rest|0° / 74°|9|

連続版は36秒ごとにゲーム、相方、視聴者、単独、再びゲームへ移る。撮影途中の切り貼りは行わない。9回の仕草と画面注視の有無を入力と照合する。

旧映画館版は頭の反応の倍率を作品順に0.22、1、0.68に固定した。製品は演技による注視の優先度が0のとき、顎の接触重みから `1 − 0.78 × 重み` を計算する。顎に手を添える最終版は接触前の1から、重み0.8に達すると0.376になる。前傾と腕を下ろす姿勢は1。瞳にはこの倍率を掛けない。

今回のgame-0では `frames/game-0/product` が初回撮影（最大接触重み1、頭の倍率0.22）、`chin-test-1` が調整案の試写、**`chin-final` が配布データから撮影した最終版**。検証時は `chin-final/done` があれば最終版を使う。最終版は124〜749フレームの626枚で重み0.8を保ち、腕の角度で指先の位置を調整した。同区間で計算上の手首目標との最大差は0.000465 mm。重み0.8は腕の動きに対する拘束の割合であり、皮膚への接触面積や接触の確率は示さない。新たに配布データで全作品を撮影した場合は `product` に最終版が出力される。

## 計測値

各製品版の `trace.jsonl` に再生中の姿勢と仕草、開始通知、瞳と頭に加えた反射、演技の注視優先度、瞬き、最終的な視線と頭の角度、手首・頭の変位、足首のずれ、接触重みと手首IK目標との差を保存する。`verify.py` は両版の連番、視線採用時刻と座標、最初の反応まで5フレーム（160 msを超える最初の描画）、姿勢と開始通知、値の有限性、演技注視の優先を照合する。接触は骨と計算目標の計測であり、指の見え方は映像で確認する。

## 顎に手を添える姿勢の試写

製品版の撮影に `-ChinTake chin-test-1 -Preview` を追加すると、初回の撮影を残したままgame-0だけを750フレーム評価する。124フレームから30枚ごと、110・115・120・180・360・660・749フレームを加えた28枚を両画角で保存する。試写の完了印は `preview`。本撮影は別の未使用名で `-ChinTake chin-final` を付け、`-Preview` を外す。この版を含む検証には `verify.py` に `--chin-take chin-final` を付ける。撮影時に製品が承認した各クリップと校正のハッシュを `approved.json` から照合する。初回の撮影ではハッシュの記録を追加する前だったため、差し替えた場面では再撮影の記録を使う。
