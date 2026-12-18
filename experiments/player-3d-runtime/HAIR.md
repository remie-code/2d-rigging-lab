# Remie Live　髪の揺れを増やした版

[Start-Remie.cmd](Start-Remie.cmd) を次にダブルクリックすると、調整後の Windows 版が開く。起動中の Remie Live は先に終了する。初版に戻す場合は、このフォルダーの PowerShell で `.\Start-Remie.cmd original` を実行する。どちらも同じ設定と再生データを使う。通常の操作は [LIVE.md](LIVE.md) にある。

[13.8 秒の比較動画](local/dynamics-hair/review/hair.mp4) は左が初版、右が調整後。上段では肩の前の房とネクタイ、下段では長い後ろ髪の戻り方を見比べられる。会話、傾きと切り返し、2 回の前傾を実時間で抜粋した。984×1096、20 fps、276 コマ、音声なし。

- [静かな正面](local/dynamics-hair/review/1-0389.jpg) と [会話中](local/dynamics-hair/review/7-0998.jpg)
- [傾き](local/dynamics-hair/review/2-0204.jpg)、[最初の切り返し](local/dynamics-hair/review/2-0270.jpg)、[逆側からの切り返し](local/dynamics-hair/review/2-0390.jpg)、[収まり](local/dynamics-hair/review/2-0459.jpg)
- [上向き](local/dynamics-hair/review/4-0091.jpg)、[最初の前傾](local/dynamics-hair/review/5-0128.jpg)、[2 回目の前傾](local/dynamics-hair/review/5-0363.jpg)

## 撮影と確認結果

[髪の計算](Assets/Hair/README.md) は後ろ髪、肩の前の房、外にはねる短い毛に変更を加えた。前髪と、顔・身体・ネクタイの制御はそのまま。シーン生成時の looseHair が調整の有無を決める。起動後に変更する設定は増やしていない。

正面左は [Wave 3](DYNAMICS.md) の既存画像を読み取り、正面右は同じサンプルを再撮影した。背面は [HairRear.cs](Assets/HairRear.cs) で初版と新版を別レイヤーに置き、両方に時刻順に同じ入力を適用して撮影した。背面カメラは (0, 1.18, −2.25) m から +Z に向け、縦画角 30 度、480×560。比較用の合成では正面の y=80〜799 と背面の y=26〜549 を固定で切り出す。動画は区間 7 の 16.4〜20.4 秒、2 の 3.0〜8.0 秒、5 の 1.2〜4.2 秒と 5.4〜7.2 秒を使う。

local/dynamics-hair/ の samples.csv、hair.json、profile.csv に結果を残した。

| 確認したもの | 初版 | 調整後 |
|---|---:|---:|
| 区間 7 全体の後ろ中央の慣性によるずれの平均 | 1.35 mm | 4.69 mm |
| 区間 2 の 4.503 秒、同じ指標 | 8.46 mm | 39.12 mm |
| 区間 2 の 6.503 秒、同じ指標 | 12.06 mm | 48.48 mm |
| 胸の孤立した白い片が 200 画素以上の画像 | 0 枚 | 0 枚 |
| 同 40 画素以上の画像 | 27 枚 | 21 枚 |
| 4-0091 の両袖と 5-0363 のスカートの指定範囲にある白画素 | 0 | 0 |
| 腰の固定範囲で肌色に近い画素の総数 | 0 | 0 |

- 慣性によるずれはその版の同じ姿勢で慣性を加えない目標と、計算した毛先の距離を示す。初版と新版の間で後ろ中央の毛先の位置を直接比較すると、静かな 1-0389 は 0.60 mm、切り返しの 2-0390 は 60.50 mm 離れた。区間 3 の顔追跡が止まって身体が戻った 4〜8.5 秒では、新版の慣性によるずれの最大は 0.19 mm 未満。
- 7 区間の全 5,699 件で入力と顔・体・ネクタイなど髪以外の 113 列が一致した。正面 834 組、背面 319 組。衣装とタイの投影値は 834 姿勢で全て一致し、最小差 1.242 mm、重なり 0。試写と本撮影の samples.csv もバイト一致した。
- 胸の 2-0204 で指定範囲の白画素は 44 → 34。正面では肩の前の髪がつながり、袖とスカートを大きく突き抜ける様子は重点姿勢で認めなかった。腰は正面の x=306〜414、y=600〜649 で R > 130、R > G+6、R > B+4、G > 100 を数えた。いずれも固定した範囲や色の目安で、全ての交差を判定する検査ではない。
- 今回はオフラインの撮影と Windows 版のビルドまでを実施した。新版のライブ起動、iPhone、Spout2、OBS との動作は試していない。初版の検証用アプリと既存の test_live.py は従来のパスに残した。

## 再現

前提は [Wave 3 の再生環境と描画済みデータ](DYNAMICS.md)。以下はリポジトリルートで実行する。調整後の Windows 版は初版の local/live-input/ をそのまま使う。初回準備でこのフォルダーがない場合だけ python experiments/player-3d-runtime/motion.py live-input で用意する。

~~~powershell
# 調整後のオフライン撮影、再検査と比較動画
& .\experiments\player-3d-runtime\build.ps1 -Dynamics -Hair
& .\experiments\player-3d-runtime\replay.ps1 -Dynamics -Hair
python experiments/player-3d-runtime/review_hair.py
python experiments/player-3d-runtime/Assets/Hair/check_fragments.py --hair
python experiments/player-3d-runtime/hair_media.py

# 調整後の Windows 版を別の場所にビルド
& .\experiments\player-3d-runtime\build.ps1 -Live -Hair
~~~

- 調整後の出力先は local/build-dynamics-hair/、local/dynamics-hair/、local/build-live-hair/。試写時は再生コマンドに -StillsOnly を加える。local/dynamics-hair-preview/ に 45 組の正面と背面を撮影する。試写の比較表は python experiments/player-3d-runtime/hair_media.py dynamics-hair-preview で作る。
- 初版を再ビルドするときだけ [Wave 3](DYNAMICS.md) の -Dynamics または [Wave 4](LIVE.md) の -Live を単独で使う。これらは旧制御を明示して local/build-dynamics/ または local/build-live/ に出力する。初版の replay.ps1 -Dynamics は local/dynamics/ を更新するので、今回の比較では実行しない。
- Windows 版のビルドログは local/build-live-hair.log。Wave4Hair.unity の looseHair=1 とビルド成功を確認した。初版は local/build-live/ のまま。両方とも生成物は Git 対象外。
