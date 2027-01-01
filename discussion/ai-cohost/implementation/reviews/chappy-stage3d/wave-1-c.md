# W1 C　独立レビュー第1回

2027-01-01　**承認。W1 Cの修正依頼なし。** [実装記録](../../waves/chappy-stage3d/wave-1-c.md)の5ファイルを[計画](../../orchestration/chappy-stage3d-wave-plan.md)、W0の[A](../../waves/chappy-stage3d/wave-0-a.md)・[C](../../waves/chappy-stage3d/wave-0-c.md)、親の `channel-protocol-messages.ts` と送受信スキーマに照合した。

- Cockpitの文単位判定は同じ接続から身体版と定義を取得し、4操作すべてでその版を使う。旧版の判定・連続抑制・応答が新版の再生や待機通知に混入せず、記録には当時の版とクリップが残る。空候補、片側限定・同ID後付け、旧親、再接続も確認した。
- Node v24.19.0 で記録の302件を再実行し全件合格。履歴保存2件は一時領域のハードリンクが隔離環境で拒否されたため、対象2ファイル12件を通常権限で再実行した。追加で親の `channel-exchange-examples.json` の `bodyChange` を模擬接続に流し、版0→空→版2の途中で旧playがタイムアウトしても、同一発話のopen・append・append・endが接続1で通り、新版のwaveだけ通知されることを確認した。
- 補足の記憶保存テストはHEADでも正規表現と実装の間に `roleId` の差がある。単体型検査の既存6診断は実装側の報告で、今回再検査していない。実親からの切替配信、実際の3D描画・VCは未確認。

今後、低水準の `connectChannel().sendMotion` を直接利用する場合は版の省略に注意する。省略時は送信時点の版で補われる。今回のCockpit経路は判定時の版を明示しており影響はない。
