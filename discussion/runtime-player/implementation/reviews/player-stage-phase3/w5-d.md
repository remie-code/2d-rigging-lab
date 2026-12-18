# Wave 5 D　2Dの変形と3Dの動作計算の独立レビュー

**合格。** 実モデル2体の評価276件と固定枠のPNG 8組が、[Phase 1.5の基準・採用版](../runtime-core-performance/w2-quality.md)、[Phase 2](../player-stage-phase2/w4-d.md)、今回の作業ツリーで一致した。3Dは[Wave 2で本人採用版と比較した専用ビルド](w2-d.md)と[Wave 4の通常版・隔離版](w4-c.md)の動作計算を照合し、演技の変更を認めなかった。実時間の滑らかさや配信映像は別に判定する。

## 2Dの実行条件と結果

実装担当がNode.js 24.19.0で[比較器](../../../../../experiments/runtime-core-performance/quality/run.mjs)を直列実行し、2回とも終了値0。HEADは `121fa4cd` で、未コミットのPhase 3を含む。両報告の `packages` と `apps/runtime-player/src` の変更一覧は、独立検査時の作業ツリーと一致した。各区間で既定のバリアントと物理設定から初期化し、先頭から入力を順に適用した。

| 対象 | 入力と連続区間（0始まり） | 描画対象・頂点・マスクあり | 一致した行 | PNGのフレームと寸法 |
|---|---|---|---|---|
| 本人 r2242 | 本人の記録由来、2600〜2699と4058〜4093 | 56・11,066・5 | 136＋初期2 | 2600、2650、2699、4076。273×720 |
| チャッピー r844 | 台本による動作、140〜239と466〜501 | 42・15,578・6 | 136＋初期2 | 140、190、239、484。474×720 |

[保存先](../../../../../experiments/runtime-core-performance/quality/)は `local/` 以下。4世代の計8報告を読み、過去6件のSHA-256を当時の記録と照合した。今回の `report.json` の再計算値は次の通り。

| 実行名 | SHA-256 |
|---|---|
| `w5-phase3-self` | `7dab688b0120ef4768d4ceb054da9263160e1cf459a485260e5c6632a07003d1` |
| `w5-phase3-chappy` | `e3e4758ca391be9611bf14c77f5dcb86c888c3212f589cb78733db3eaf7aaac0` |

独立検査では比較器の差分判定を通さず、Nodeの厳密な等価比較を使った。

- モデルごとに `w0-base-*` を起点に `w2-*`、`w4-phase2-*`、`w5-phase3-*` の `identity` 全13項目と `rows` 全件を照合した。入力全体、JSONに戻した `frames` と `config`、実Exportのマニフェスト・モデル・アトラス・テクスチャのSHA-256を再計算して一致した。
- 初期状態の位置と連番を確認した。各行の[比較項目](../../../../../experiments/runtime-core-performance/quality/compare.mjs)は非表示を含むCoreとシーンの全頂点、可視性、不透明度、描画順、マスク、物理を含む次状態。差はなく、両候補の `mismatches` は空。比較器は各区間の最後に初期・先頭・中間の古い出力を再検査してから報告を保存する。
- 全8実行の `player.mjs` とPNG 32枚を再ハッシュして報告と照合し、各PNGを同じモデル・時刻の基準とバイト比較した。Phase 1.5採用版以降の評価用バンドルは両モデルとも `3b58dc2462b19ebbf72514a88159caf888c4812f27174cedfbba9f3667d04f57`。この値が示す範囲は[評価とソフトウェア描画](../../../../../experiments/runtime-core-performance/quality/player.mjs)に限られる。

## 固定枠と配信枠

今回の8枚を目視し、本人のまぶたと頭の傾き、チャッピーの顔の向きと戻りを確認した。左端でαが0を超える画素は本人2650番の髪で40個、チャッピー190番の細い列で380個。どちらも基準から存在する。ここでは `modelBounds` を高さ720画素に描くため、外側は写らない。

[Wave 1の実画像](w1-f.md)で確認した左右への拡張や解像度による構図の違い、[Wave 4の受信画像](w4-f.md)で確認したストレートαと白黒背景への合成、3D選択中のBrowser透明化は別の出力条件である。今回のPNG一致から配信枠の見切れ解消や送受信の画素一致を推定しない。区間外を含む物理履歴、実時間の入力選択、WebGL、OBS、過去のBrowser同時描画の小幅な速度低下も今回の判定外とした。

## 3Dの動きに関する確認

`apps/player-3d/local/` の3ビルドで `Stage3D_Data/Managed/Assembly-CSharp.dll` を照合した。Wave 2の `build-replay` のSHA-256は `c59aff0b7a6387775017ee8e5a5c6050250023e62702b28c0c7980b32999df8d`。`build` と `build-isolated` は[Wave 4の通常・隔離版の記録](w4-c.md)とそれぞれ一致した。実モデルのJSONとBundleのハッシュも[書き出し時](w2-b.md)と一致し、Bundleは `w2-02/completed` と一致した。

独立にMono.Cecilで上記DLLと `RiggingLab.Stage3D.Format.dll` を読み、Motion・Input・Formatに属する本体のあるメソッドを比較した。型・メソッド名、ローカル変数の型、命令と引数を取り出し、参照を完全名、分岐先を命令位置、浮動小数を往復可能な表記にした。コンパイラが付けたクロージャと内部関数の番号を揃えた。

- Wave 4の通常・隔離版はMotion 82、Input 37、Format 51の計170件で一致した。Wave 2専用版には撮影・集計などがさらに68件ある。共通170件のうち差はMotionの4件。身体の初期化で両手首を記録する参照、髪の登録で代表3房を保持する参照、髪の更新で接触を数える処理、タイの初期化で仮想終端と衣装投影を記録する処理に限られた。
- [StageMotion.Tick](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/StageMotion.cs)と各制御計算に差はなかった。[StagePlayer](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StagePlayer.cs)から[StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs)へ描画間隔を渡し、入力を読んで演技を進めてから描画する経路も確認した。入力の時刻と頻度、フレーム間隔、カメラや送信の違いは計算本体の照合だけでは評価できない。[正面合わせと途絶](w4-e.md)の実機検証とも区別した。

## 再現手順

独立レビューでは[Phase 2の軽量試験](../player-stage-phase2/w0-d.md)を再実行し、25件すべて合格した。モデルの再評価やUnity・GPUの起動は重ねず、上記の保存証跡を検査した。

~~~powershell
node --test --test-reporter=spec experiments/runtime-core-performance/quality/compare.test.mjs experiments/runtime-core-performance/bench/measure.test.mjs experiments/runtime-core-performance/player/replay.test.mjs experiments/runtime-core-performance/player/core-source.test.mjs
~~~

2Dの評価を新規に行う場合は、[品質比較手順](../../../../../experiments/runtime-core-performance/quality/README.md)に沿って `RIGGING_ROOT` に実Exportを置いた親ディレクトリを指定する。性能計測と時間を分け、リポジトリ直下から実行する。

~~~powershell
Push-Location experiments/runtime-core-performance/quality
try {
    $self = Join-Path $env:RIGGING_ROOT 'second-rigging-6-sol/runtime-export'
    $chappy = Join-Path $env:RIGGING_ROOT 'astra-chan/exports/astra-chan-runtime'
    $run = 'w5-review-' + [guid]::NewGuid().ToString('N')
    node run.mjs compare "$run-self" $self ../inputs/local/w0/self.json w0-base-self
    if ($LASTEXITCODE) { throw 'Self comparison failed' }
    node run.mjs compare "$run-chappy" $chappy ../inputs/local/w0/chappy.json w0-base-chappy
    if ($LASTEXITCODE) { throw 'Chappy comparison failed' }
} finally {
    Pop-Location
}
~~~
