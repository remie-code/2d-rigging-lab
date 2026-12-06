# 顔の接近で身を乗り出す動作のレビュー

配布物とソースの判定は合格。実測フレームを入力すると Stage Motion を切った状態でも顎・首元・上体にかかる Body Y が働き、正面に戻ると姿勢が復帰した。配信者が自分のカメラで動いたときの見え方と、強さ・追従速度の好みは実機で確認する。[Wave 計画](../orchestration/body-y-forward-lean-plan.md)・[実測値と造形の根拠](../../research/body-y-forward-lean-tracking-evidence.md)

## 入力と既存設定

| 確認項目 | 結果 |
|---|---|
| 正面から近づいて戻る | 保存済み iFacialMocap の正面・近・遠の頭位置 Z と補間した中点で、平滑化前の目標値は正面 0 → 中点 −5 → 近 −10 → 中点 −5 → 正面 0 → 遠 0。既定の Lag 75% では最後の値へ連続的に追従する。 |
| Stage とモデルの独立性 | Stage Motion を有効・無効にした両テストでモデルの近端は −10。無効の Stage は倍率 1 を保った。 |
| 欠落と既存の体の動き | 頭位置、近遠校正、または対象パラメータが欠けたフレームでは Body Y のパラメータを出力しない。Body X/Z の回転・水平移動・反転・平滑化の既存回帰テストが通った。 |
| 旧プロファイル | Body Y 未記載の保存プロファイルを復元すると、新スロットに Body Angle Y が割り当たり、既存の無効化や各軸の設定が復元された。利用中の tracking-default の保存ファイルを読み比べ、旧版の全16スロットと新版の既存スロットが一致した。選択中の iFacialMocap Profile には近遠校正が保存済み。 |

独立レビューで Body Y、既存のパラメータ出力、Auto Map、旧プロファイル、Control Channel 契約の5ファイル52テストを再実行して全件合格。初回に指摘した公開スキーマの差分を再確認し、`intent.set` と `intent.envelope` の双方で `body-y` の ID と範囲 −1～+1 が実装に一致した。[Body Y テスト](../../../../apps/runtime-player/src/main/live-mapping/body-y-forward-lean.test.ts)・[契約の同期テスト](../../../../apps/runtime-player/src/main/control-channel/contract/channel-protocol-contract.test.ts)

## 配布物の照合

- 普段の [Runtime Player.exe](../../../../apps/runtime-player/dist/win-unpacked/Runtime%20Player.exe) の SHA-256 は `13B7E1A81A10C2DBA2F789E57341FB3E8F285F8C75F7F80073750B0B00E84F09`。同梱の `resources/app.asar` は `29D82516ED51E0E0878EF45CD9C23081180F802C916B4F38AE90399E91BD38C3`。独立レビューでハッシュを取り直し、ASAR 内の `out` 全13ファイルがビルド出力とバイト単位で一致することを確認した。
- tracking-default の起動設定が指す [Runtime Export](C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export/runtime-export.json) は revision 2240。Body Y 17組のターゲット、キー値、変形量が作業モデルと完全一致した。4096 × 4096 アトラスの配置は52件で、実テクスチャの SHA-256 は manifest と一致した。revision 2149 のバックアップは同じ親ディレクトリの `runtime-export.before-body-y-rev2149` にある。
- 配布 ASAR 内の Stage 評価関数へ実際の export と既定衣装を渡して確認した。描画リストに含まれ不透明度が正の33部品中、32部品で −5、−10 の両方で頂点が移動した。首とネクタイにも移動が出た。0 に戻したときは全表示部品が元の頂点座標に一致した。
- 実装担当は、配布 exe を一時ユーザー領域で起動し、普段の export、入力校正、保存済み割当を使って UDP を送信した。Stage Motion 無効で各姿勢45フレーム後の Body Y は、正面 0、中間 −4.999988、近 −9.999988、正面復帰 −0.000024、遠 約0。Stage Motion 有効でも近端は −9.999976。普段の設定ファイルでは Stage Motion 有効、Depth Scale の強さ 0.08 が保存されている。

Player 全体は実装担当の検証で157ファイル1087テスト、型検査、ビルド、パッケージ作成に合格した。任意のリポジトリ全体の `check:source` には、今回の差分外である `main/physiology/index.ts` の既存の再エクスポート規約違反が残る。

## 実機確認

利用者がフェイストラッキングで顔を寄せて戻る動作を試し、現在の追従と造形を採用した。前傾時の首裏の襟にわずかな崩れが見える点も確認し、今回はこの見え方で運用する。

Tracking Player の **Live Controller** で接続中に普段の正面姿勢を取り、**Look Forward** を押す。**Motion Safety** で **Stage Motion Off** にし、顔を正面からゆっくり寄せ、元の位置に戻す。顎の下に首元が隠れる深さ、襟と上体の動き、復帰時の速さを確認する。感覚を調整する操作は **Mapping → Body → Body Y** の **Strength** と **Lag**。
