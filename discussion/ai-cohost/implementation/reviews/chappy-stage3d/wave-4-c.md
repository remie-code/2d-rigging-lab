# W4 C　独立レビュー第1回

2027-01-01　**承認。W4 Cの修正依頼なし。** [計画](../../orchestration/chappy-stage3d-wave-plan.md)、W0の[A](../../waves/chappy-stage3d/wave-0-a.md)・[C](../../waves/chappy-stage3d/wave-0-c.md)、[W1 C](../../waves/chappy-stage3d/wave-1-c.md)と[W4 C](../../waves/chappy-stage3d/wave-4-c.md)を実装と照合した。

- Soulの17ファイル429件をNode v24.19.0で再実行し全件合格。両場の思考・視線4通りで観測と区画計算を共有し、視線だけでは思考も発話も起動しない。思考OFF時は取得済み画像も失効し、視線だけを止めた場合は保留中の思考を維持する。窓交代・消失、VC切断、KILL、撮影中の身体交代、旧接続・遅着時の解除と送信抑止を確認した。
- 親の `channel-gaze-state`、`channel-body.integration`、`screen-gaze` の20件も合格。pnpmのリンク作成が隔離環境で拒否されたため通常権限で再実行した。2D・3D共通の版付き送信、ゲーム以外への注視、逆順・期限切れ、2Dの明示注視優先を照合した。
- 試作の `gaze/run.py` は出力だけを模擬し、既存の3作品を読み取り専用で検証した。全750時点で送信有無と強さが一致。採用11・19・9件、座標最大絶対差2.22×10⁻¹⁶。CLIと同じ計算で既存の203・250・162件に一致し、再生時刻 `timeMs` を除く615件すべてが親のJSON Schemaに適合した。

実窓・実VC・Unityでの注視競合や描画の見え方は今回未確認。視線は両場とも暫定OFFで、設定の保存・UIはW6で扱う。
