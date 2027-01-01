# W0 B　独立レビュー第1回

2027-01-01　**合格。Bの修正依頼なし。** [Bの設計記録](../../waves/chappy-stage3d/wave-0-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)と、そこから参照する設計・試験4文書に照らして確認した。

- `StageFormat.cs`、`stage3d-manifest.ts`、Exporterの `StageOutput.cs` と手順書を照合。合成fixtureは版1・85骨・7形状。版2の19役に限り3役一組を追加する方針と閉眼・口形の合成は `git show b11eb3da` に整合する。現行の指30役と袖4役を保ち、モデル2ファイルの外に調整を置く移行・復旧手順は妥当。
- `StageHost.cs`、`StageMotion.cs`、`stage-three-d.ts` とIPC両端で初回描画、顔校正と手入力の分離、出力解除、LFを除く64 KiB上限を確認。[A](../../waves/chappy-stage3d/wave-0-a.md)・[C](../../waves/chappy-stage3d/wave-0-c.md)との境界は親が接続別の bodyRevision を検証し、Unityは子セッションで選択を区別する。Aの修正後の activate・sendFrame もこの分担に一致した。
- 試作の `Turn.cs` は現行の必須骨にない下腿と足首を使う。[D](../../waves/chappy-stage3d/wave-0-d.md)の能力判定、接地・顎の調整、部位別の引き継ぎ、30 fps・3.6秒と追加割り込みの比較、W3本人承認までの停止条件と一致する。

文書・ソースの静的確認のみ。W1以降に実モデルの指・脚・追加形状のBind、版1ではInkなしの口形、同一描画前の取消、追跡とOBSの回帰、比較映像を確認する。ビルド・Unity起動・実機試験は未実施。
