# チャッピーの3D演技と6通りの移行

2026-12-29。Unity上の無音試作。[設計判断](../architecture/stage3d-motion-continuity.md)と[2Dでの比較](neutral-continuity.md)を参照。以下の映像はこのPCのリポジトリ直下の `tmp/` にあり、Git管理外。最新版の入口は `tmp/chappy35-links/links/index.html`。02で「旧モデルと比較」を押し、4.07秒で止めると目元の差が分かる。01は新版同士で個別調整Cとの比較もできる。

## どこで判断が変わったか

以下のパスは `tmp/chappy34-turn/` から。記号は各比較内でのみ有効。

1. **振り向き**（`index.html`）。画面左の相方への目線、顔の向き、瞬き、表情を揃えた。顔と首中心のAと、胸が遅れて回り、肩・骨盤・脚・腕が参加するBを比較。本人は明確にBを支持。共通化の前に、異なる身体の使い方を経験することにした。
2. **追加5本**（`five/index.html`）。Aは首を二段階でかしげる。Bは腰を引いて覗き込む。Cは仰け反り、膝で受けながら手が前に出る。Dは片脚に体重を預け、視線を外して右手を顎へ。Eは嬉しそうに笑う。本人は特にDを以前より高く評価。Eは咳き込むようで時間の取り方に違和感があった。
3. **笑い**（`laugh/index.html`）。E1は原版、E2は原版の1.1〜5.1秒を6秒に延ばしたもの。E3は笑み、吸気、一息の中での小さな肩の揺れ、一度収まってからこぼれる笑いを作り直した。本人はE3を選んだ。複数要素を変えたため、咳に見えた原因を速度だけに特定はできない。
4. **個別調整**（`bridge/index.html`）。Dを終えてからE3を流す条件と、Dの3.6秒の姿勢を引き継いでE3に入る方式Cを比較。開始時刻を揃えた再生と笑い出しを揃えた再生を用意。Cでは頭からの手首の相対位置を保ち、手を下ろす部分にD後半の軌道を使った。本人は明確にCを支持。手を離す時刻や荷重の残し方はこの組に合わせていた。
5. **共通化**（`links/index.html`）。以下の6通りを同じ合成処理で生成。本人は組み合わせごとに作り直したいほどの違和感はあまり感じなかった。個別版との同一性や、どの割り込みでも成立することまでは求めていない。

## 共通機構の試験条件

全て30 fps、12秒。最初の36フレームは揺れを馴染ませるための非収録区間。108フレーム目（3.6秒）にその場の姿勢を取得し、次の演技の開始位置から重ねる。表中の値は移行先が持つ試作設定。右手の保持・解放は、移行元が顎に手を添えている場合だけ使う。

| 番号 | 移行 | 観察点 |
|---|---|---|
| 01 | 考え込む → 笑う | 0.89秒手を残し、1.56秒かけて解放。個別版と手の軌道を比較 |
| 02 | 考え込む → 驚く | 0.03秒で解放を始め、0.61秒かけて手を前へ |
| 03 | 考え込む → 振り向く | 3.41秒保持し、1.37秒かけて解放。指先と肘を同時に見る |
| 04 | 身を乗り出す → 驚く | 02と同じ驚き。前傾と腰の引きから反動へ移る |
| 05 | 首をかしげる → 笑う | 01と同じ笑い。頭の傾きが残る |
| 06 | 振り向く → 考え込む | 相方から視線を外し、腰を移しながら顎へ手を上げる |

合成時は移行元と移行先の開始姿勢の差を、顔、首、胸、腰で異なる時間をかけて戻す。脚は足首の位置を保つようにIKで解く。顎に手を添えた状態では頭に対する位置を使って腕を解き、解放時は肘・手首の局所回転を補間する。03の初回は指先が追従しても肘が横に張ったため、頭の回転量に応じて肩と手首にも分担させた。組別の分岐は比較用の個別版のみ。顎に手を添える状態は演技側の指定で、接触の自動検出はしていない。

## t19で再確認した範囲

- 旧版はt18の33 Lite。新版はClaudeのt19を同条件で軽量化した35-lite（181,740三角形）。登録名とIDは「チャッピー 33 Lite」・`chappy-33-lite` を維持した。制作元は別ワークスペースの `output/chappy/31-likeness/README.md`、書き出し仕様は `32-runtime/README.md`。
- 既存の通常閉じ目とにっこり閉じ目を更新。02・04では表情対応版の処理で `Startled` を108フレームから0.19秒で1、128から0.44秒で0.64、149から0.64秒で0にした。閉眼時には弱め、口が開くほど `MouthFlat` を弱める。122フレームでどちらも100と約20.48（0〜100）を確認。`WrySmile` は今回の演技では使っていない。
- 6本と個別版を再撮影。旧版との横並び、3画角、0.5倍速、停止位置の維持を確認。本人は新版を了承。足首ボーンの初期位置からの最大ずれは6本で約0.0021 mm以内。手を保持した区間で手首の計算目標との差は約0.20 mm以内。靴底や指先と皮膚の接触精度を測った値ではない。
- 通常版Stage3Dで登録先から初回描画を確認。通常版用の設定は従来の19役のまま。表情対応ブランチの再生試験では追加3役を含む22役で、驚き・苦笑いと発話・閉眼・リセット、揺れを確認した。会話から追加表情を駆動する経路や、今回の合成処理の製品統合は未実施。

## 再現入力と撮影

[演技と撮影のソース](../../../experiments/chappy-stage3d-motion/Links.cs)はUnity Editor専用。`Turn.cs` が振り向きと脚、`Five.cs` が追加5本、`Laugh.cs` が笑い比較、`Bridge.cs` が個別調整、`Links.cs` が共通機構と比較の呼び出し。`Stage.cs` と `core.cs` がモデルとカメラを扱う。映像・モデル・Unityプロジェクトは含まない。

撮影は専用Exporterで作ったUnityプロジェクトの `Chappy32.prefab` を使用。対応するbundleのSHA-256はt19が `28d2b144af622287b3c74e08d876c0709a2656f624e369a782d7bc1e4cb81c41`、t18が `ca9257781b4d5aa1dd91a3dadbe4d11ef11483fd17493d7c0c392a0c79f3fdf4`。別途モデル制作側のUnity素材とlilToonが必要。登録先のbundle単体では撮影できない。

リポジトリ直下からPowerShellで実行。依存先は `feature/stage3d-expressions` の `b11eb3daff49e7aa3e18a5fe913cb8aa8236483f` を展開した作業ツリー。下記はt19の再撮影用。新規の出力先を使う。

```powershell
$repo = "$PWD/tmp/stage3d-expressions"
$source = 'C:/workspace/remie/codex/astra-3d-modeling/output/chappy/35-lite'
$out = "$PWD/tmp/chappy-recapture-$([guid]::NewGuid())"
New-Item -ItemType Directory $out | Out-Null
Copy-Item experiments/chappy-stage3d-motion/* $out
Copy-Item "$repo/apps/player-3d/Unity/Assets/Stage/Motion/Face/ExpressionDriver.cs","$repo/apps/player-3d/Unity/Assets/Stage/Motion/Face/ExpressionResponse.cs" $out
& "$out/prepare.ps1" -Repository $repo -Source $source
$unity = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Unity.exe'
Start-Process -FilePath $unity -ArgumentList @('-batchmode','-force-d3d11','-buildTarget','Win64','-projectPath',"$out/Unity",'-executeMethod','Act34.Links','-logFile',"$out/Links.log") -Wait -WindowStyle Hidden
```

出力先は `$out/links/1`〜`6`、個別調整Cは `7`。各360枚ずつの `%03dp.jpg`（配信画角720×864）、`%03df.jpg`（全身576×1008）、`%03ds.jpg`（斜め65度720×864）。01の比較例は次の通り。

```powershell
ffmpeg -framerate 30 -i "$out/links/7/%03dp.jpg" -framerate 30 -i "$out/links/1/%03dp.jpg" -filter_complex "hstack=inputs=2,format=yuv420p" -c:v libx264 -crf 15 "$out/compare.mp4"
```

旧版の単体演技を辿る場合は別の新規出力先で `$source` を `33-lite` に変更し、実行メソッドを `Act34.Film`、`Act34.Five`、`Act34.Laugh`、`Act34.Bridge` とする。笑いE1の冒頭240枚は `five/E`、個別版の冒頭108枚は `five/D` を使う。旧版には追加3役がないため、旧版6本を再撮影する場合はコピー先の `Links.cs` で表情ドライバーの作成・検査、指示・適用、FACEログを外す。旧版の撮影時は6本のみで、7本目の個別版は別撮りだった。
