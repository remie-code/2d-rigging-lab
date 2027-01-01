# W1 B　Unity の入力分離と3Dモデルの互換性

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)・[W0 の契約](wave-0-b.md)に基づく。

## 変更

- [共通形式](../../../../../packages/stage3d-format/README.md)は schemaVersion 1 を維持し、motion 版1の7役、版2の19役と追加3役一組を扱う。既存 Exporter は同じ Format を参照する。[モデル別調整](../../../../../packages/stage3d-format/Runtime/StageCalibration.cs)は別 JSON とし、ID・bundle ハッシュ、基準回転、左右の脚の親子と長さ・スキン参照、右手と顎の設定を検査する。Bind は現姿勢を変更しない。
- [StageMotion](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/StageMotion.cs) は追跡から開始する。`ActivateAutonomous()` で手の寄与、身体、表情と揺れを初期化し、その子セッションでは後着の顔・手を反映しない。自律姿勢を評価した後に `TickAutonomous` で追加表情と揺れを適用する。追跡への復帰は新しい子セッションで行う。
- `b11eb3da` の [表情合成](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/ExpressionResponse.cs)と[適用](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/Face/ExpressionDriver.cs)を自律曲線の現在値に合わせた。驚きと苦笑の和を最大1に正規化し、瞬きと笑い目で弱める。MouthFlat は閉眼補正前の驚きに、母音合計から得た閉口度と口角の補正を掛ける。単発要求の追加補間や別通信は導入していない。

## 検証

- [Format CPU試験](../../../../../packages/stage3d-format/Tests~/test.ps1)は標準、Unity パッケージの Newtonsoft.Json 3.2.1 通常版と AOT 版の3構成で各260拒否例を含め合格。7・19・22役、追加組の不足や実形状欠落、指・袖、調整不一致、脚の誤接続と顎の能力を含む。
- `apps/player-3d/tests/{host,transport}/test.ps1` で表情の重ね合わせ、既存制御、手入力、切断などに合格。`experiments/player-stage-phase3/motion/integration/{test,compile}.ps1` と `hairtie/test.ps1` で顔の校正、鏡像、入力喪失、30/120 Hz、両ビルド定義のコンパイル、髪5束×5699姿勢と保持、ネクタイの比較に合格。
- Unity 2022.3.22f1 Win64、D3D11、RTX 4070 SUPER。`./apps/player-3d/build.ps1 -Replay` 後に [bindings.ps1](../../../../../apps/player-3d/tests/bindings.ps1) を各組に `-Manifest <manifest>` で実行。全5組で実モデルの Bind、静的初回描画の READY と 1080×1920 PNG、合成した顔・手の観測と自律への切替が成功。旧 Remie で従来の比較専用衣装と頂点数が異なったため、今回の試験入口だけでその専用検査を外した。既存の振り子比較は維持した。

| 実体 | 顔 | 指 | 袖 | 検証結果 |
|---|---:|---:|---:|---|
| Remie v1.7 | 7 | 0 | 0 | 追跡と切替に合格 |
| Remie v1.8 振袖 | 7 | 30 | 4 | 指30役の正のウェイトを確認 |
| 登録中のチャッピー 33 Lite | 19 | 0 | 0 | 追加表情なしで動作 |
| 制作側 35-lite | 22 | 0 | 0 | 驚き・苦笑と閉眼・口角・母音の合成に合格 |
| 制作側から別配置 | 22 | 30 | 0 | 同じ表情試験に合格。指30役と脚4役の正のウェイトを確認 |

チャッピー3組は `chappy-33-lite`、bundle SHA-256 `28d2b144…4cb81c41` と初回 PNG のハッシュが一致。別配置の驚きと苦笑を画像でも確認した。制作側の親ディレクトリを SourceRoot とし、[追加工具](../../../../../packages/stage3d-exporter/Tools~/add-bindings.ps1)に `runtime` の全指役名を同名の骨へ対応付けた表を渡した。ローカル出力は `apps/player-3d/local/chappy-w1-bind/models/runtime`。[再実行試験](../../../../../packages/stage3d-exporter/Tools~/test-add-bindings.ps1)で再現性と元の組の不変性、既存出力や入れ子への拒否を確認した。通常版・登録・外部の制作物は変更していない。

## 残件

別配置でのみ `-Profile` に試験用の `rest: []`、`heightM: 1`、左右の UpperLeg 直下の LowerLeg とその直下の Foot を指定した。脚の Bind とウェイトの確認用で、身長は未実測。W3 で実寸、基準姿勢、顎との接触、動作中の接地を検証する。自律の IPC と ready での対応通知、実会話、送信と OBS は W2。顔・手の実カメラ入力は今回の試験に含まない。
