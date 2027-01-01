# W6 E　発話中の身体交換と障害復帰の独立レビュー

**初回合格。要修正なし。** [実施記録](../../waves/chappy-stage3d/wave-6-e.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W0の入力契約](../../waves/chappy-stage3d/wave-0-a.md)、[W5の受信検証](wave-5-e.md)、W6の[A](wave-6-a.md)・[B](wave-6-b.md)・[C](wave-6-c.md)と照合した。Unity・GPUは再起動していない。

## 独立再検証

- [集計器](../../../../../experiments/chappy-stage3d-motion/verification/switch-report.py)の `--measure` を実機 `e0828ed5-e033-45e1-86cf-bdebd87c04f4` と模擬 `25132b68-99e0-466b-a6f9-137310ae21c8` に実行し、両方の保存済みJSONと全項目一致。実機209件・模擬204件のハッシュを配布資産、複製モデル、保存ビルドと照合した。親は同じ `ba37c9ac…`。専用名簿と受信ソース、プロファイルとキャッシュの除去、記録中に認証URLがないことを確認した。
- [Cockpit](../../../../../experiments/chappy-stage3d-motion/verification/switch-cockpit.mjs)は固定会話・無音再生を使用。1回のhelloから版1〜9まで空候補と63組の復帰を4回繰り返し、直前版と版省略の計8件を拒否。場・接続世代の維持、文ごとに単一の発話ID、全要求の受理、再生停止0は実行時の検査と完了記録で確認した。各発話ID自体は記録に残らない。実機の復帰通知から同じ文の終了まで順に1,078・1,157・1,168・1,036ms。復帰後に同じ文の演技は再送されず、次の文で笑いが始まった。
- [障害操作](../../../../../experiments/chappy-stage3d-motion/verification/switch-stage.mjs)は起動時に保持した子ハンドルに限定。[OS照合](../../../../../experiments/chappy-stage3d-motion/verification/verify-child.ps1)でPID・親PID・実行パスを調べ、生存と所有を再確認する。[認証後](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-child.ts)のconfigureを送った専用ソケットを切断し、実子1の終了から61ms後に自動起動。実子2の異常終了後はエラーと出力不在を経て手動再試行で実子3が起動し、2D復帰時に正常終了した。[再接続後は自動再試行しない処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts#L229)とも整合した。
- 専用送信名、出力1080×1280、身体別の構図設定は維持された。QPCを独立集計すると、各交換で送信元不在があり、前後の可視画像間は約9.382・7.790・7.976・2.972秒。保存38枚に透過と不透明画素があり、各接続の先頭・末尾でも2D→3D→3D→3D→2Dを確認した。送信名の維持と映像の連続性は区別する。
- 2DはStageへの送信値、3Dは子への送信値で各復帰後と次文の開閉を確認。正常終了した実子3は216行中215行で有効な入力があり、同じ入力番号の開度と5母音の和の最大差は約1×10⁻⁷。全行で母音とInkが一致した。実子1・2と2Dの最終描画の唇、実音声・実OBS・外部配信・VCは未確認。

裁量として、次回は受信機停止時に画像取得用のintervalも明示的に解除するとよい。今回は専用Electronの終了までの短い期間だけ残る。選択窓の消失や場別設定、復帰中の停止と保存拒否の組合せはA・Cの個別試験の範囲である。
