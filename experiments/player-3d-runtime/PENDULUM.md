# Remie Live　振り子版の比較

最初に [頭を止めたときの正面比較](local/pendulum-hold/review/front.mp4) を見ると、胸元の毛先の違いが分かりやすい。左は前回の調整版、右は振り子版。傾いた姿勢で体を止めても、振り子版の毛先はそのまま進み、元の位置を通り過ぎてからゆっくり戻る。

| 比較 | 正面 | 背面 |
|---|---|---|
| 途中で姿勢を固定した試験、8.7 秒 | [肩の前の房](local/pendulum-hold/review/front.mp4) | [後ろ髪の裾](local/pendulum-hold/review/rear.mp4) |
| 本人の連続した入力を再生、13.8 秒 | [会話・首の切り返し・前傾](local/dynamics-pendulum/review/front.mp4) | [同じ動きの背面](local/dynamics-pendulum/review/rear.mp4) |

## 試すとき

配信と、現在の Remie Live や同じ入力を使うアプリを終了した後に、[Start-Remie-Pendulum.cmd](Start-Remie-Pendulum.cmd) をダブルクリックする。振り子版の設定は local/live-pendulum/settings.json に独立して保存する。初回はライブ待機、Spout2 停止。受信したら普段の位置で「正面校正」を押して約 1 秒静止する。前回版の校正は引き継がない。

iPhone の送信先 UDP 49983 と Spout2 の固定名 RiggingLab-W4-Remie3D は両版共通なので、同時には使わない。[操作方法](LIVE.md) は同じ。前回版に戻すときは振り子版を終了して、いつもの [Start-Remie.cmd](Start-Remie.cmd) を開く。入口、前回のアプリと設定は維持している。

## どこで止めたか

[姿勢保持の試験](Assets/HairStop.cs) は区間 2 の記録を先頭から再生し、左右それぞれの傾きの途中、156 番（2.601 秒、頭 +22.28 度）と 288 番（4.801 秒、−21.21 度）で止めた。各場面の最初の 1.3 秒は本人の記録からの抜粋。「姿勢を固定」に変わった後は身体、呼吸、目、口、ネクタイをその姿勢のまま保ち、髪だけを 1/60 秒ずつ 3 秒間進めた。本人がその姿勢で静止した記録ではない。

前回の制御と[振り子の制御](Assets/Hair/README.md) を別々のモデルに適用した。どちらも入力を止めた瞬間の状態をそのまま使う。時刻指定は試験用の再生側だけにある。髪側には骨の姿勢と経過秒数だけを渡す。

[停止時](local/pendulum-hold/review/front-156-026.jpg)、[0.3 秒後](local/pendulum-hold/review/front-156-032.jpg)、[0.8 秒後](local/pendulum-hold/review/front-156-042.jpg)、[3 秒後](local/pendulum-hold/review/front-156-086.jpg) を同じ画角で比較できる。停止後は描画せずに計算だけ 12 秒まで続け、静止したときの位置を基準にした。表は 156 番で止めたときの毛先の横方向の距離。骨列の計算値で、単位は mm。

| 毛先 | 前回の最初の行き過ぎ | 振り子版の最初の行き過ぎ | 振り子版の反対側への戻り |
|---|---:|---:|---:|
| 肩の前 LockL | 7.31 | 33.20（0.27 秒） | 10.87（0.77 秒） |
| 肩の前 LockR | 9.68 | 32.69（0.30 秒） | 12.23（0.82 秒） |
| 後ろ中央 | 8.32 | 34.98（0.47 秒） | 11.94（1.23 秒） |

両方向を通じ、振り子版の 3 秒後の横ずれは肩前で最大 0.07 mm、後ろ中央で 0.83 mm 以内。12 秒後の 3 点の XYZ 座標は両版とも記録精度で一致した。local/pendulum-hold/held.csv と hold.json に計算値を残した。保持試験の全 832 行で身体・顔・ネクタイの 44 列が対応する前回の実測再生結果と一致した。保持中は停止サンプルの値を使い続ける。

## 連続入力と見た目

通常の動画は区間 7 の 16.4〜20.4 秒、2 の 3.0〜8.0 秒、5 の 1.2〜4.2 秒と 5.4〜7.2 秒を順に抜粋した。左は [前回の撮影](HAIR.md) の local/dynamics-hair/ にある正面と背面の画像、右は同時刻の振り子版。どの動画も 20 fps、実時間、音声なし。正面は 720×840 の全景から中央寄りの 612×612 を固定で切り出し、背面は 480×560 をそのまま使用する。カメラは動かさない。

- 全 7 区間 5,699 件で、髪以外の入力と出力 113 列が一致した。正面 834 組、背面 319 組。タイと衣装の投影結果も 834 姿勢で前回と一致し、最小差 1.242 mm、重なり 0。比較結果は local/dynamics-pendulum/hair.json と profile.csv にある。
- [会話](local/dynamics-pendulum/review/front-7-0998.jpg)、[切り返し](local/dynamics-pendulum/review/front-2-0386.jpg)、[前傾](local/dynamics-pendulum/review/front-5-0362.jpg) で房のつながりと袖の前後を確認した。胸の指定範囲 2-0204 で白画素 34 → 26、4-0091 の両袖と 5-0363 のスカートの指定範囲はいずれも 0 → 0。正面の腰の肌色候補の総数は 0 → 0。胸の白い孤立片の候補が 200 画素以上の画像は 0 → 0 枚、40 画素以上は 21 → 13 枚。固定範囲と色による目安で、全頂点の接触判定ではない。
- 今回は非表示でのオフライン再生と別の Windows 版のビルドを確認した。振り子版のライブ起動、実際の iPhone 受信、Spout2、OBS、長時間稼働は確認していない。

## 再現

[前回のビルド環境と出力](HAIR.md) を前提とする。リポジトリのルートから次の順に行う。ライブ用ビルドは既存の local/live-input/ を読み取り専用で利用する。

~~~powershell
& .\experiments\player-3d-runtime\build.ps1 -Dynamics -Pendulum
& .\experiments\player-3d-runtime\replay.ps1 -Dynamics -Pendulum -Hold
python experiments/player-3d-runtime/pendulum_media.py --hold
& .\experiments\player-3d-runtime\replay.ps1 -Dynamics -Pendulum
python experiments/player-3d-runtime/pendulum_media.py
python experiments/player-3d-runtime/Assets/Hair/check_fragments.py --pendulum
& .\experiments\player-3d-runtime\build.ps1 -Live -Pendulum
~~~

[再生スクリプト](replay.ps1) は撮影後に [数値検査](review_pendulum.py) を実行する。出力先は姿勢保持が local/pendulum-hold/、通常再生が local/dynamics-pendulum/。比較アプリは local/build-live-pendulum/RemieLive.exe。local/build-live-pendulum.log で Wave4Pendulum.unity のビルド成功を確認した。生成物はいずれも Git 対象外。
