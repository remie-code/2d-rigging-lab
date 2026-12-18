# Wave 0 A・E　Stageの交換と観測の独立レビュー

**判定　合格（1回目）**　[工程](../../orchestration/player-stage-phase3-plan.md)のA・Eに必要な接続条件と、別プロセス間で最新の観測と校正を対で渡す根拠が揃った。対象は[契約](w0-a.md)と[Node実験](../../../../../experiments/player-stage-phase3/stage/)の3ファイル。製品への組込み、実モデルの読込、描画や配信の成否はこの判定に含めない。

## 設計適合

- [合意](../../../architecture/stage-phase3-decisions.md)と基点 `121fa4cd` を照合した。[登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)の共有、書込ロックと置換、[Stage別選択](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts)の登録UUID別編集と500 ms後の保存を維持する方針。3Dの書出しIDは登録簿の `packageId` とIPCの `modelId` に対応する。保存キーは登録簿の `modelId`。別の場所や人物への誤継承を避けられる。Cの受渡し資料でもこの区別を明記するよう申し送り済み。
- [現行の読込排他](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts)と[起動時の出力復元・終了処理](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts)を確認した。要求世代を共通化し、選択の確定と送信成功を別に扱う計画は妥当。[F](w0-f.md)と枠、座標、Browserの透明化、OFFの維持、送信者不在の照合が整合する。[C](w0-c.md)によるspoutDX実名照合とFの外部照合は後続で両方必要。
- [既存の受信点](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.ts)では記録直後に `onTrackingFrame` が呼ばれる。既存の正規化を経ると `trackingStatus-1` が0.01になるため、Eが原値から追跡状態を分離する方針は妥当。[従来の入力](../../../../../experiments/player-3d-runtime/Assets/RuntimeInput/LivePacket.cs)・[正面合わせ](../../../../../experiments/player-3d-runtime/Assets/RuntimeSession.cs)・[Dの契約](../../../../../experiments/player-stage-phase3/motion/contract.md)と軸、度・m、14個の表情値、校正、欠落後の復帰を照合した。追跡無効、入力元の無通信、子との通信終了を区別できる。

## 試験適合と再現

Windows、Node v24.19.0、リポジトリ直下で `node --test experiments/player-stage-phase3/stage/probe.test.mjs` を独立に1回実行。**5件合格、失敗・取消・スキップ各0件**。3ファイルの `node --check` も通過。担当側の6回とは別集計。127.0.0.1の自動割当TCPポート、別Node子、合成入力を使用した。

| [試験本体](../../../../../experiments/player-stage-phase3/stage/probe.test.mjs) | 独立確認したこと |
|---|---|
| 80–92行 | 初期状態は送信無効。出力有効化後、40 ms遅延する子が100件中1件目と100件目の観測・校正の組だけを返した。出力無効化、停止応答、正常終了の順序を確認 |
| 94–101行の2件 | session不一致とtoken不一致を個別に検出し、configure前に拒否した。親の切断後に子は正常終了 |
| 103–110行 | 送信有効状態の子を強制終了し、親が異常終了とソケットのcloseを検出 |
| 112–117行 | 送信有効状態で親側の接続を終了し、停止要求なしで子が正常終了 |

## 裁量判断と後続の確認

名前付きパイプとの比較は導入条件の比較。ループバックの性能優位は立証していない。採用した方式で接続、認証失敗、滞留制限、終了を試すというWave 0の目的には足りる。A・Eに今回の修正必須事項はない。

- **W1**　[wire](../../../../../experiments/player-stage-phase3/stage/wire.mjs)は行ごとの版・session・連番・typeを確認する簡易版。試験側は最初の接続時に待受を閉じる。製品では認証前の誤接続後も正しい子を受け入れ、64 KiB上限、要求との `replyTo` 照合、世代・期限切れ、重複停止を試す。
- **W2**　[模擬子](../../../../../experiments/player-stage-phase3/stage/mock-runtime.mjs)は入力処理中に次の命令を読まない。制御応答を入力待ちにしない要件、ACK欠落時の回復、通信中の遅延を含む古い観測の排除は未実証。校正や追跡無効の実データによる比較も後続。
- **W3–5**　模擬出力の実体は真偽値。送信名・画素・透過の維持、隣のStage、保存と再起動、親の強制終了と子ハングの併発、孤児防止、実測fpsは実プロセスで判定する。
