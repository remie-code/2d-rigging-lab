# 手を振る演技に2D版を追加する

[検証スクリプト](verify.mjs)は毎回 `tmp/chappy-w7-add/` に専用ディレクトリを作る。通常のスロット、配布カタログ、登録モデルの変更は不要。Windows、Node 24、ローカル依存、履歴保存のためにハードリンクを作れる作業先が必要。リポジトリ直下で実行する。

```powershell
node --experimental-transform-types experiments/chappy-stage3d-motion/product/extensions/verify.mjs --check
node --experimental-transform-types experiments/chappy-stage3d-motion/product/extensions/verify.mjs --live
```

- `--check` はUnityの能力応答だけを模擬する。モデルとGPUがなくても親の候補、実際のループバックWebSocketでの要求、2D再生値、親が選択した3DのIDと履歴を確認できる。
- `--live` は同じ試験で[既存の隔離版](../../../../apps/player-3d/tests/isolated-build.mjs)とD3D11を使う。GPUを専有し、ほかのUnity試験を止めた状態で実施する。[W4の実機試験](../../../../apps/player-3d/tests/autonomous-chin.mjs)と同じく、手元の `apps/player-3d/local/build-isolated`、隔離用Spout送信機とプラグイン、`apps/player-3d/local/chappy-w1-bind/models/runtime/model.stage3d.json` と対応する35-liteのbundleを用意する。モデルは読み取り専用で、対応する校正だけを専用スロットに複製する。送信名は起動ごとにランダムに割り当てる。

## 配置と再読み込み

1. [initial](initial/) の中身を専用スロットの直下に配置する。[意味と感情例](initial/performances/wave.json)には共通の `wave` を使い、[3Dの対応表](initial/performance-bindings/3d/wave.json)で `viewers` から [wave-right](initial/stage3d-motions/speech/wave-right.json) を参照する。腕を上げ、650〜1710 msで手を二度振り、2600 msで終える。2Dの候補は空で、同じ組を直接要求しても拒否される。
2. [addition](addition/) の中身を同じスロットに追加する。[2Dの対応表と検証用の動き](addition/performance-bindings/2d/wave.json)は同じIDで別のクリップ `wave-test` を使う。腕の上げ下げを0〜1、手首の振りを−1〜1で表す。視聴者を見る場面の[首を傾ける姿勢](addition/stage3d-motions/neutral/listen-tilt.json)と[一度うなずく仕草](addition/stage3d-motions/neutral/soft-nod.json)も追加する。姿勢は終点を保つ。仕草は姿勢に重ねる差分なので、両端を単位回転にする。
3. 追加直後も古いスナップショットの2Dと待機は空。通常の反映時は再起動する。この試験では同じNodeプロセスで起動時の読込処理を再実行し、Channel、再生状態、実機ならUnityプロセスも作り直す。ビルド工程はない。両身体に同じ説明と感情例が出ること、2Dの仮パラメータがない身体では引き続き候補が空であることを調べる。

## 証拠の読み方

出力先は実行時の先頭行に表示する。`summary.json` の `before` と `after` を比較する。

- `twoD` は接続時の候補と再生要求の応答。`samples` は親の実再生処理が出力した検証用パラメータで、腕が上がったまま手首の符号が正・負・正・負・正と移り、最後に両方ゼロになる。現行2Dモデルへの腕の実装と描画は含まない。
- `threeD` は身体切替で更新された候補と親の承認一覧。`events` のbegin、play、end、発話ファイルのSHA-256と共通の説明が一致することを確認する。`history` は `slot/speech-motion-archive/` に保存した定義の内容ハッシュと更新時刻。3Dの履歴を保持し、2Dの履歴が別に増える。会話ログは使わない。
- `selections` は視聴者への待機を親が選んだ順序。抽選の乱数を0に固定し、最初の8秒後に仕草を始める。`--live` の `notices` はUnityから届いた仕草開始通知。
- [実機の検査](unity.mjs)は `before.csv` と `after.csv` の描画直前の値を使う。`unity.arcs` は650 msから265 msずつ4区間で、右上腕・前腕・手首のフレーム間角度差の最大値を合計したもの。各区間20°超を確認する。`nodDeg` と `tiltDeg` はうなずき中と発話から姿勢へ戻ったときの頭の角度差の合計。初回の緩やかな傾きは1フレームの差がゼロに丸まることがある。角度差の合計は関節の絶対角度や回転方向を示さない。映像の見栄え、OBS受信、音声、会話の判定はこの試験の対象外。
