# W1 B　任意の指と Stage3D の受信契約

ループ 1 / 1　**合格**（モデル形式、Exporter 補助、手の受信と失効）

## 設計適合

[統合計画](../../orchestration/hand-tracking-product-plan.md)・[製品判断](../../../architecture/hand-tracking-product.md)・[観測 v1](../../../architecture/hand-observation-v1.md)に照らし、以下を確認した。

- [StageFormat](../../../../../packages/stage3d-format/Runtime/StageFormat.cs) は従来の bones を維持し、fingers があるときだけ全30役割の一意性、パス、親、有限な姿勢、節間の長さ、スキンの骨参照を検査する。省略は許可し、明示した null や空配列は拒否する。旧モデルの再保存で fingers は追加されない。
- [StageFingerPaths](../../../../../packages/stage3d-exporter/Editor/StageFingerPaths.cs) は複製モデル内の Transform から相対パスを組み立てる。実物試験用の名前に製品は依存しない。既存 StageExporter.Export が configure 後と保存後に Bind を実行する。
- [StageHandInbox](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageHandInbox.cs) は左右、点数、信頼度、欠測、保持と最終検出時刻、整数と座標の上限を C の送出契約と同じ条件で検証する。反転設定を座標に適用せず渡し、同一世代での変更を拒否する。顔の受信状態から独立して最新のみを保持し、連番重複・逆転、撮影時刻の逆行、停止済み世代を排除する。送信時点の経過と受信後の経過を足し、120 ms を超えると新規扱いを止める。

## 試験適合と結果

[検査ディレクトリ](../../../../../experiments/hand-tracking-rig/) の test-contract.ps1 は実 Unity API でコンパイルし、代替シーンで形式と観測を試験する。外部 B の result.txt と照合し、Tests.exe を共有 JSON と形式の既存 fixture で再実行した。形式の両版、シリアライズ、拒否151件と、Exporter・観測・順序・鮮度・停止54件が合格した。最終版の追加試験では世代の最大安全整数、画像の幅の上限と高さの下限、座標の下限、信頼度の上限を同時に受理できた。

probe.ps1 -Bind の非描画 Unity ログと bind.txt を点検した。実行した検査と形式の C# 全ファイルが作業ツリーと一致した。通常と振袖で旧マニフェストは登録元と一致し、各衣装の登録元・旧版複製・指付き複製の bundle は SHA-256 が同一だった。旧版と指付きの Bind が計4件合格し、各指付き複製には異なる30パスがあった。独立レビューでは Unity を再起動していない。

## 裁量・残件

任意指定の単位を両手一式とした。両衣装の実物確認は既存 bundle と新旧のマニフェストを使ったもので、制作プロジェクトでの bundle 再出力は未検証。指の実駆動・左右反転の適用は W2、実 IPC の外枠・ACK・転送遅延を含む失効は W3 の対象。W1 B の修正要求はない。
