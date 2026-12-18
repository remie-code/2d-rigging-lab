# Wave 0　振り子版と同じ動きを比べる

[本人が確認した振り子版](../../../discussion/runtime-player/implementation/reviews/player-3d-feasibility/w4-hair-pendulum.md)の保存済みオフライン再生を基準にする。[モデル・入力との接続条件](contract.md)は別記。ここでは Unity、通信、GPU を使わず、記録も設定も書き換えない。

## 保存した基準を確認する

リポジトリ直下で Python 3.10 以降を使う。標準ライブラリと既存の [motion.py](../../player-3d-runtime/motion.py) の読み取り処理だけで動く。

~~~powershell
python -B experiments/player-stage-phase3/motion/baseline.py
~~~

- [本人の収録](../../../discussion/runtime-player/implementation/reviews/player-3d-feasibility/_map.md)は `experiments/player-tracking-recorder/recordings/1.json` 〜 `7.json`。95秒、5,699件、追跡有効5,022件。各ファイルの SHA-256 を `sources.json` と照合し、時刻、追跡状態、頭・位置・両目・表情の全値を入力と再生記録に突き合わせる。校正は区間1の有効値の成分別中央値。
- 以下の基準ディレクトリは `experiments/player-3d-runtime/local/` の下にある。入力と撮影指定、結果CSV、指定されたJPEGを群別に検査する。群の SHA-256 は、相対パス順に「UTF-8のパス、NUL、ファイルのSHA-256生バイト」を連結して算出した。保存済みの版とバイト単位で一致することを確認する。画像の復号や見た目の判定は行わない。
- `dynamics-pendulum/` は連続再生。身体・顔・髪・ネクタイはモデル上の計算結果。正面834枚と背面319枚を確認する。タイと衣装の投影は834姿勢で最小差1.242 mm、重なり0。全表面の非貫通までは分からない。
- `pendulum-hold/` は[停止試験](../../player-3d-runtime/Assets/HairStop.cs)。区間2の先頭から156番と288番までを別々に再生し、各停止前1.3秒の26点と停止時を記録。**停止後は模擬試験**で、身体・呼吸・顔・タイの44列を固定し、髪だけを1/60秒刻みで進める。振り子版の正面と背面は各174枚。停止から3秒までの世界Xと12秒後の静止位置の差を mm に換算し、胸前左右と後ろ中央で最初の2極値、3秒時点の残りを表示する。後ろ中央の初回は156番で −34.978 mm（0.467秒）、288番で +34.577 mm（0.500秒）。これらは比較値で、許容差の指定には使わない。

## 後続の候補と比べる

1. 既存の再生先を上書きしない。候補用の隔離したローカル出力先に同名の2ディレクトリを用意し、両方に `sources.json`、`input.csv`、`neutral.csv`、連続側だけに `stills.csv`、`clips.csv`、`rear.csv` をそのまま使う。保存済みの出力CSVや画像は候補へコピーしない。生データ、出力、ログは Git 管理外に置く。
2. [MotionReplay.cs](../../player-3d-runtime/Assets/MotionReplay.cs) と同じく、区間ごとに脱力姿勢と全ドライバーを初期化する。時刻を単精度秒にして直前との差を取り、先頭は0秒起点。無効な入力も順番どおり身体→顔→髪→タイに同じ差分秒で適用する。撮影のために1フレーム保持する間は演技を進めない。静止画は最寄りの入力、動画は20 fpsの各時刻までの最新入力（先頭前は先頭）を使い、0始まりの入力番号で合わせる。
3. 連続側に `samples.csv` と `profile.csv`、停止側に `held.csv` を基準と同じ列名・単位・行順・記録精度で新規に出す。この3表の比較では列順と出力値の数値表記だけの差は無視する。時刻や入力などの固定条件は文字列で照合する。停止側で比較するのは `variant=pendulum` の416行。以前の比較対象 `loose` は省略可。撮影画像は数値比較とは別に残す。

~~~powershell
# 比較処理の自己照合。候補を実行した証拠にはならない
python -B experiments/player-stage-phase3/motion/baseline.py --compare experiments/player-3d-runtime/local
# 後続の実行例。$candidate は両ディレクトリを含む候補出力先
python -B experiments/player-stage-phase3/motion/baseline.py --compare $candidate
~~~

終了値0は基準の整合と、比較指定時は出力の数値一致を示す。1は証拠の欠損・破損、時刻・入力・行数などの条件不一致。差分の評価を止め、元の条件で取り直す。2は比較可能な出力差。列ごとに最大絶対差と区間・秒（停止試験は停止番号・相対秒）を出す。該当時点の前後を見て、丸め、制御、描画のどこで差が生じたかを記録する。候補の画像や生成経路は自動判定しない。数値が一致しても同じ実行由来の画像と再生手順を確認するまで採否を保留する。

## 同じ時刻の画を並べる

基準の正面は (0, 1.33, 2) m から −Z、垂直画角28.6°、720×840。[背面](../../player-3d-runtime/Assets/HairRear.cs)は (0, 1.18, −2.25) m から +Z、30°、480×560。連続側の `frames/2-0204.jpg` と `rear/pendulum-2-0204.jpg` のように同番号で比較する。停止側は両方向とも `pendulum-156-026.jpg` が156番の停止時、032、042、086が0.3、0.8、3秒後。[既存の比較動画](../../player-3d-runtime/PENDULUM.md)では右側が振り子版。

| 区間 | [顔と身体](../../../discussion/runtime-player/implementation/reviews/player-3d-feasibility/w2-pose-face.md)・[髪とタイ](../../../discussion/runtime-player/implementation/reviews/player-3d-feasibility/w3-hair-tie.md)で比べる箇所 |
|---|---|
| 1・2 | 正面の呼吸と脱力、2-0204から反転する首・胸・反対側の肩・肘、胸前の房のつながり。停止試験では胸前が先に返り、後ろが遅れて減衰するか |
| 3・4・7 | 追跡無効と復帰、4-0091の袖。3は約0.87秒以降548件が無効で、大きな左右往復の証拠には使えない。無通信は別試験 |
| 5 | 5-0128と5-0363で接近、顎、腰、後ろ髪、タイの中段の離れと戻り。深い前傾の既存単体試験は模擬入力 |
| 6・7 | 6の3.05秒で笑い閉じ、13.14秒で瞬き。7の4.54秒・16.64秒（272・998番）で視線、21.16秒・24.24秒（1269・1453番）で会話中の口形。音声との一致は未確認 |
