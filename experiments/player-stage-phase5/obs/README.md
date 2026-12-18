# Phase 5　隔離したOBS受信と黒白合成の照合

[W4の検証条件](../../../discussion/runtime-player/screens/player-stage-phase5/migration.md)に沿い、[Eの試行](../runtime/README.md)の `--obs` から [obs.mjs](../runtime/obs.mjs) が [observe.py](observe.py) を起動する。試験スロットの静止画を比べる。OBS本体、通常プロファイル、配信出力、録画、独立受信機、Playerは起動しない。通常名へ切り替える引数もない。GPUを使う実試行はEが他の計測と直列に実行する。

## オフライン試験

Python 3.11 x64、NumPy、Pillowを使用。リポジトリ直下から次を実行する。

```powershell
python.exe -B -m unittest discover -v -s experiments/player-stage-phase5/obs
```

[単体試験](test_observe.py)はネイティブ受信を模擬する。DLLの読み込み、GPU描画、ソケット通信は行わない。合成したストライプで比較とPNGの復号を確認する。一時画像は `apps/runtime-player/local/Phase5/obs-test-*/` に限定し、テスト終了時に片付ける。

## 呼び出しと隔離

```text
python.exe -B experiments/player-stage-phase5/obs/observe.py --watch <run UUID> <first|restart> <sender UUID>
```

両IDは小文字でハイフン付きの異なるUUID v4。受信名は `RiggingLab-Stage-test-<sender UUID>` に固定。Eが起動枠と送信元、接続番号、切替先のモデル種別を確認する。作業先は `apps/runtime-player/local/Phase5/runtime/<run UUID>/<first|restart>/` のみ。既存の `receiver/` から名称固定の原画を読み、新しい `obs/` にのみ書く。間接パス、再解析ポイント、複数のハードリンクを持つ入力ファイル、既存の出力先を拒否する。途中で失敗した場合も新規試行にする。

[専用ホスト](../../player-obs-spout/obs_host.py)でlibobs 33.0.3 x64の非公開ソースを2つ保持する。win-spoutのDefaultが3、Premultiplied Alphaが4、既定のポーリング値が100であることを確認する。フロントエンドがない場合のモジュール全体の初期化結果は `session.json` に記録し、受信ソースの登録・描画は別に検証する。Phase 4の[取得処理](../../player-stage-phase4/verify/obs/run.py)からフレームの一致判定とハッシュだけを利用する。通常名の起動処理は呼ばない。

## 行ごとの応答

標準入力はラベル1行、標準出力はJSON 1行。起動後の `{"ready":true}` を待つ。次の順序で、Eが原画を保存してからラベルを送り、応答を受け取ってから事後原画を保存する。

| 事前原画 | 入力 | 応答 | 事後原画 |
|---|---|---|---|
| 2d.rgba | 2d | `{"captured":"2d"}` | 2d-after.rgba |
| 3d.rgba | 3d | `{"captured":"3d"}` | 3d-after.rgba |
| return.rgba | return | `{"captured":"return"}` | return-after.rgba |

`first` は3姿すべて、`restart` は最初の2Dのみ。次の入力時に直前の事後原画のSHA-256を照合する。最後に `quit` を送ると、最終照合と受信ソース解放後に `{"complete":["2d","3d","return"]}` または `{"complete":["2d"]}` を返す。各行の待ち時間はE側で60秒。エラー時は進行以外のログを標準出力・標準エラーに流さず、非0終了する。

## 判定と証拠

- 独立原画は1080×1280のストレートα RGBA8。透明、中間α、不透明がすべて必要。事前・事後は同一、3Dは初回2Dと異なり、復帰2Dは初回2Dと同一であること。画像だけではモデル種別を特定できないため、E側の送信元・モデル検証も必要。
- [実描画](../../player-stage-phase4/verify/obs/render.py)と原画が両モードで同じ試行に一致するまで10秒以内で再試行する。ゼロ寸法・全ゼロ・旧像・その他不一致を別々に数える。透明黒への描画は両モードともα完全一致、モード3のRGBはα乗算後の期待値と1階調以内、モード4は原画と全バイト一致。
- [黒白の比較](../../player-stage-phase4/verify/obs/blend.py)では別の描画呼び出しを使う。RGBをα倍して四捨五入し、白ではさらに255−αを加える。モード3の両背景は期待値とRGB差0。モード4の中間α・輪郭の色差は比較用に記録する。両モードとも透明部・不透明部の差0、背景αは255、同じモードの透明黒の結果から再合成した値との1階調超の差0を確認する。
- [配置の比較](../../player-stage-phase4/verify/obs/compare.py)は同じ凍結テクスチャを1920×1080の透明キャンバス上の左上 (18, 143)、倍率 (0.5055555701255798, 0.5057291388511658) で描く。両モードとも546×647の枠外の非ゼロ画素と、バイリニア補間から2階調を超えてずれる画素が0であること。
- `obs/<label>.json` に原画と受信画像のSHA-256、取得回数、領域別の数値、条件別の判定を保存する。各モードの原寸・配置・黒・白をRGBAで残す。モード3の黒白は[可逆変換](../../player-stage-phase4/verify/obs/export_png.py)と復号照合を通し、`obs/png/<label>-3-black.png` と `obs/png/<label>-3-white.png` に原寸で保存する。画像・生記録はローカル専用。
- 判定には `complete.json` の全ラベル・前後照合、子プロセスの完走応答と終了コード0、E側の完走が必要。失敗や欠測は保留。可能であれば `incomplete.json` に段階と理由、取得期限切れなら `timeout.json` に試行回数を残す。原画取得の合間の全フレーム、OBS本体での見え方、ほかの素材との重なり、配信視聴時の挙動はこの試験では確認しない。
