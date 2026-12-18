# Wave 3　同じ姿勢で髪とネクタイの動きを比較する

[Wave 2](MOTION.md) の実測・固定カメラ・顔と身体を維持し、各受信時刻で身体、顔、[髪](Assets/Hair/README.md)、[ネクタイ](Assets/Tie/README.md) の順に更新する。区間開始時に全てのドライバーを初期姿勢から作り直す。髪とネクタイが受け取るのは骨の状態と差分秒。本人の記録に髪や布の実測は含まれていない。

## 再現

Wave 2 の `local/motion/` に完成した出力が必要。元の収録、ビルド、動画作成の前提は [Wave 2 の手順](MOTION.md)を参照。以下はリポジトリルートから実行する。Wave 3 の出力を更新し、Wave 2 の実測は読み取りだけに使う。

~~~powershell
& .\experiments\player-3d-runtime\build.ps1 -Dynamics
& .\experiments\player-3d-runtime\replay.ps1 -Dynamics
python experiments/player-3d-runtime/dynamics_media.py
~~~

- Windows アプリは `local/build-dynamics/RemieDynamics.exe`。非表示、低優先度、保存済みの 7 区間だけを使う。VRChat、OBS、Spout、UDP は起動しない。ライブ性能の測定ではない。
- `local/dynamics/` の `samples.csv` が全件、`profile.csv` は選んだ撮影姿勢の衣装投影検査、`report.json` は集計。画像は `frames/` に区間番号と 0 始まりのサンプル番号で保存。Wave 2 と同じく変形を反映するために 1 描画フレーム待つ。
- 試写には `replay.ps1 -Dynamics -StillsOnly` と `python experiments/player-3d-runtime/dynamics_media.py dynamics-preview` を使う。試写も全件を計算し、正面の撮影を 45 枚に絞る。試写先は `local/dynamics-preview/`。結果や生データを Git に加えない。

既存出力の再検査は Unity を起動せずに実行できる。最後の画像走査は NumPy も使う。

~~~powershell
python experiments/player-3d-runtime/review_dynamics.py
pwsh -File experiments/player-3d-runtime/Assets/Hair/test-hair.ps1
pwsh -File experiments/player-3d-runtime/Assets/Tie/test-tie.ps1
python experiments/player-3d-runtime/Assets/Hair/check_fragments.py
~~~

## 比較資料　2026-12-18

`local/dynamics/review/` に左右比較を置く。左が Wave 2 の固定状態、右が今回の応答。動画 `compare-1.mp4` 〜 `compare-7.mp4` は 984×638、20 fps、計 800 コマ、40 秒。区間内の抜粋は Wave 2 と同一。区間 6 と 7 では表示時刻が飛ぶ箇所で抜粋が切り替わる。音声なし。

- `contacts.jpg` は胸、袖、スカートで見えた貫通の比較。胸で孤立していた弧が髪の房につながり、上向きで袖を突き抜けていた後ろ髪と、前傾でスカート前に広がっていた白い面は見えなくなった。
- `reverse.jpg` は傾きと反転、`rest.jpg` は正面、追跡無効後の戻り、笑みと会話、`reach.jpg` は前傾と戻り。帽子から下がる黒い輪は頭に追従し、傾いた場面で髪の後ろに残る。
- `tie.jpg` は区間 5 の衣装だけを横から撮った補足資料。[断面用カメラ](Assets/TieProfile.cs) は +X から −X を向き、世界 X の ±80 mm に絞って手前の袖を除く。画像の右が正面。左の比較対象は同一の身体入力を別のモデルに適用し、衣装の骨に揺れを足さずに撮った。顔や髪は除外している。断面に見える空洞はカメラで切った部分。
- 正面カメラは高さ 1.33 m、距離 2 m、垂直画角 28.6 度で固定。Wave 2 の全 5,699 件と照合し、時刻、追跡状態、入力・顔・身体の全列一致。正面画像は 834 組。区間 7 の 4 姿勢をもう 1 フレーム保持して確認し、目の領域は全て一致。試写と本撮影の `samples.csv` もバイト一致。

## 揺れの開始と収まり

区間 2 の頭の傾きは 3.40 秒の +36.44 度から 4.50 秒の +0.79 度を経て 5.65 秒の −36.31 度へ変化した。同じ姿勢で慣性を加えない目標と比べた後ろ中央の髪の先端の差は順に 0.95、8.46、0.28 mm。逆方向に戻る 6.50 秒には 12.06 mm、7.65 秒には 0.67 mm。区間 3 では 0.80 秒に 19.70 mm、追跡停止後に身体が中立へ戻った 3.00 秒に 0.14 mm。区間 3 の復帰は制御側の応答で、本人が正面へ戻ったかは測れない。

区間 5 の 2.138 秒で、ネクタイの結び目直下から先端までの胸基準 Z 変位は +126.76 mm。これは先端と胸の隙間を示す値ではない。胸の接触判定用カプセルまでの隙間は上部 0、中段 20.57 mm。前傾で上部の接触を保ちながら中段が離れ、布がほぼ鉛直に垂れた。3.188 秒の中段の隙間は 6.63 mm、4.172 秒で 0、次の 6.054 秒で 19.17 mm。胸の前傾と先端 Z の極大の時刻差は最初の前傾で約 0.10 秒。通信遅延の計測には使えない。

## 判定の範囲

[正面の検査](review_dynamics.py)では指定した長方形内で明度 180 以上の画素を数える。位置は左上原点、終端を含めない。区間 2 の 0204 番は x=408〜461、y=508〜573 で 1,144→44。残るのは連続した毛束の端。区間 4 の 0091 番は左右の袖で 3,811→0 と 3,852→0。区間 5 の 0363 番はスカート上で 4,071→0。固定範囲の補助指標なので、腕や肩に合わせて動く衝突の有無は画像でも確認する。[髪の孤立片検査](Assets/Hair/README.md)では 200 画素以上の候補を含む画像が 64 枚から 0 枚に減った。細い遊び毛や脇のすき間は小さな候補として残る。

ネクタイは撮影した全 834 姿勢で 232 頂点を胴の 1,842 面と比較。最小投影差は 1.242 mm、−0.1 mm 未満の点は 0。制作側で使った高さのしきい値を静止時の縫い目に合わせて 0.1 mm 調整した。詳細は [ネクタイの投影検査](Assets/Tie/README.md)を参照。未撮影時刻、頂点間の面同士、座位、髪とタイの相互接触、最上部が離れるほど深い前傾、実機の連続動作と本人の所感は未確認。
