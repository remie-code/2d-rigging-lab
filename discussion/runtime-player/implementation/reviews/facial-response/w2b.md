# Wave 2B　3D閉眼の独立レビュー

2026-12-21、Review-Sylph、ループ1。**合格。要是正なし。** [実装計画](../../orchestration/facial-response-plan.md)・[採用条件](../../../architecture/facial-response-decisions.md)・[Wave 1の受け渡し](w1.md)に照らして、Unityの駆動・再生4ファイルと試験4ファイルの差分を確認した。

## 設計と結果

- `three-d-tracking.ts` → `StageInputInbox.cs` → `StageInputFrame.cs` → `FaceDriver.Apply` を追跡。左右別の閉眼範囲は毎回の入力から読み、頭の正面合わせや鏡像の切替から独立。旧入力は各0〜1。左右0.1〜0.5と0.2〜0.8で入力0.3、0.35を与えると閉眼量は0.43125に収束し、同じ頭の校正で両側を既定範囲に切り替えると0.37375になった。
- `FaceResponse.Closure` で各眼を正規化して0〜1に制限し、モデルの感度を掛けて上限1とする。感度の下限は `StageMotionProfile.cs` が0に制限する。`Advance` は左右を平均し、従来どおり笑顔の分を除く。旧 `blinkRange` は形式検証だけに残り、閉眼量に再適用されない。弱い入力で0.115、片眼だけの飽和で0.5、両眼で1を確認した。
- `StageMotionTests.cs` と `StandIns.cs` で実際の `StageMotion`・`FaceDriver` をCPU上で通し、感度0・0.75・1.15・2、鏡像、視線の減衰、笑顔と閉眼の合計上限、開く26ms・閉じる14msの応答、途絶時の80ms保持と減衰・復帰を確認した。口の推定・補間と身体の処理に差分はない。
- `StageMotionReplay.Read` は旧 `neutral.csv` を両側0〜1で再生する。校正ありの再生では末尾に `blinkLeftMin,blinkLeftMax,blinkRightMin,blinkRightMax` をこの順で追加する。部分指定は拒否し、復帰検査でも範囲を引き継ぐ。試作Bの再現には `0,0.95,0,0.95` を使用した。
- v2用 `SwingReplay.Probe` の全閉検査は、100に0〜1へ制限した感度を掛けた値の90%以上、同値＋0.001以下。感度0で0〜0.001、0.75で67.5〜75.001、2で90〜100.001となることをコードで確認した。

## 独立実行

専用ツリー直下で下記の各スクリプトを `pwsh -NoProfile -File` で実行した。重複実行や同一録測の別経路での確認は件数に加算していない。

| スクリプトと引数 | 結果 |
|---|---|
| `./experiments/player-stage-phase3/motion/bodyface/test.ps1 -EyeReference ../remie-eye-abc/B/dynamics-pendulum` | `Compare.cs` で試作Bの840件を照合。閉眼・笑顔・五母音の最大絶対誤差は5.5134296×10⁻⁷。別の7区間5,699件（うち未追跡677件）で身体・五母音が旧処理と完全一致。閉眼入力を両方0にした比較では視線・笑顔も完全一致 |
| `./experiments/player-stage-phase3/motion/integration/test.ps1` | 上記の校正・感度のほか、追跡喪失、復帰、90msの観測遅延、30Hz入力の30・120Hz描画を含む4群合格 |
| `./experiments/player-stage-phase3/motion/integration/compile.ps1` | Monoで駆動系の通常用と再生用の2構成を警告エラー扱いでコンパイル成功 |
| `./tmp/w2b/check.ps1`（ローカル検査） | 再生コードも含めMonoでコンパイル。既存の remie-v1.7-garmentknot を感度1.15で読込。旧・部分・左右非対称のCSVを確認。再生読込から閉眼計算まで同じ840件で最大誤差5.51343×10⁻⁷（0始まり748番）。743番で0.2596228、9〜10.5秒の最大0.9999992 |
| `git diff --check -- apps/player-3d/Unity/Assets/Stage/Motion experiments/player-stage-phase3/motion` | 問題なし |

## 裁量と残課題

UnityのCSVは小数6桁に丸めるため、単精度演算の差も含めた許容差を絶対値10⁻⁶とする判断は妥当。試作BとCの `samples.csv` も `Import-Csv` で直接比較した。840件すべてで五母音が一致し、笑顔は30件で差があり最大0.002148（0始まり724番）。閉眼と笑顔が同じ補間速度を使うため、笑顔の消え際に出る採用条件内の差である。v2では `FaceDriver` が `EyeSmile` を `MouthSmile` にも使うため、五母音の完全一致を口角の完全一致にまで広げて解釈しない。

v2専用のUnity実行は未確認。今回の実モデル検査はv1のマニフェスト読込とCPU処理まで。Wave 3でUnityビルド、製品経路での同期再生・見え方、モデル切替と出力を確認し、実機の合否は本人確認に残す。
