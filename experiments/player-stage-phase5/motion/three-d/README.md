# 本人の3D動作の左右を検証する

リポジトリのルートから実行する。Unity プロジェクトと GPU は他の試験と共用するので順番に使う。再生用と隔離用の [ビルド条件](../../../../apps/player-3d/README.md)、[Phase 3 の録測と基準](../../../player-stage-phase3/motion/README.md)、同 Phase の書き出しモデルと `motion/replay/local/w2-02` を使う。Python は NumPy と Pillow、親子通信は Node 24 が必要。

```powershell
& ./apps/player-3d/build.ps1 -Replay
& ./apps/player-3d/build.ps1 -Isolated -SpoutRoot $env:SPOUT2_ROOT
$test = 'experiments/player-stage-phase5/motion/three-d'
python -B "$test/replay.py"
# 直前の出力にある replay- で始まる実行名を指定する
python -B "$test/check.py" replay-xxxxxxxx
node --experimental-transform-types "$test/live.mjs"
```

結果はこのフォルダー直下の `local` に毎回新規作成する。録測と画像をリポジトリに追加しない。

- 再生は校正と観測の原軸を固定し、`-stageMotionMirror` の有無で7区間を比較する。OFF は Phase 3 の CSV と全画像を照合する。画像差は1画素の RGB 各成分を0〜255で扱い、画像ごとの平均絶対差を0.1未満とする。JPEG の圧縮差やわずかな描画差を許容するための回帰検査であり、局所的な傷の上限を保証しない。
- `-stageMotionProbe` は合成入力の専用経路。区間1が正面、2〜9は顔の向き・傾き・視線・左右位置の各正負、10〜13は上下と奥行き。14と15は同じ複合動作で、15の最終フレームだけ方向を切り替える。前後で顔と体の全列をもう一方の定常姿勢と比較する。髪・タイは前の姿勢から動くため、切替直後の画像全体は一致条件に含めない。虹彩と帽子の印の画素検査はこの実験モデルと正面カメラに限定される。
- 実通信は隔離版を非表示で起動し、合成パケットを `ThreeDTracking` に渡す。校正後、描画中の入力ログで OFF → ON → OFF と校正版の維持を確認する。UDP と送信は開始しない。再生の画像検査と実通信のログ検査は別々に行う。
