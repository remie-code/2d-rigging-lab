# Wave 5 E　送信部の限定試験と通常版の更新

## 通常版の送信部と実プラグイン

**限定試験は合格。** [W4で受信できなかった組合せ](w4-d.md)を切り分けた。[別複製](../../../../../experiments/player-stage-phase5/runtime/sender-probe.mjs)の実ファイル206件を[両台帳](w4-a.md)と独立照合し、通常版は `spout2-sender.exe` と `StageSpout.dll` だけで、残り204件は隔離版と一致。試験名は専用UUID。[停止・名簿検査](../../../../../experiments/player-stage-phase5/runtime/sender-idle.ps1)は通常の一覧、アクティブ名、試験名の共有メモリを読み取り専用で確認し、登録と解除はSDKが行う。

初回は所有者の確認で中断。次は通常DLLに隔離計測用の `StageEnableTiming` がなく3Dへの切替時に中断した。[起動条件](../../../../../experiments/player-stage-phase5/runtime/guard.mjs)で通常送信部のOBS試験に限り計時要求を外し、新規複製で再試行。実装担当が合成14件合格と実試行の終了コード0を確認した。

- 試行 `885f2d37-ec74-4b5f-bc7c-1205b03f6c09` で初回2D、3D、復帰2D、再起動2Dの4場面を確認。[libobsによる描画](../../../../../experiments/player-stage-phase5/obs/README.md)はモード3・4ともすべて初回一致。前後原画、比較出力のハッシュとモード4の原画一致を再照合。中間αは2Dで10,286画素、3Dで3,511画素。モード3の黒白合成を原画から全画素再計算してRGB最大差0。両モードでα不一致、配置時の枠外漏れ・2階調超の差は0。
- 初回・再起動とも保存115件中111件が不変、13件の割当文書を維持。送信名・待受・ロック解放と末尾の `complete`、`mappingsReleased`、複製元・アプリ不変を確認。フロントエンドなしでのモジュール全体の初期化結果はfalseのまま。実受信ソースと静止画の検証範囲に限る。OBS本体・配信は未観測。

[W4の3D送信最大間隔](w4-e.md)については独立判定を保留したまま、統括が実用上許容し更新に進むと判断した。今回の画像試験は性能の再計測を含まない。

## 通常版の切替と復旧根拠

**通常版の配置と起動前の保全照合は合格。** 事前に旧検証用の生成物13件を `src/local/Phase5` から本来の `local/Phase5` 以下へ上書きせず移動。移動記録 `deploy/verify-5e6564e7-95e1-4415-b90a-759878c00b83.relocation.json` のSHA-256は `f317d1f0803d975126314a838b563fbc07ec38e6ccf92c3b827b74ef0c19a68b`。移動先を含む全18件が候補のバンドルと一致し、実装担当のソース検査も491件すべて一致した。

[切替手順](../../../../../experiments/player-stage-phase5/release/README.md)の `--prepare`、`--apply`、`--verify` は実装担当がいずれも終了コード0、`verified: true` を確認。[稼働照会](../../../../../experiments/player-stage-phase4/deploy/backup.ps1)で停止・起動リンクを照合し、[切替処理](../../../../../experiments/player-stage-phase5/release/release.mjs)が移動前にも稼働と保存状態を検査する。今回の作業記録は `apps/runtime-player/local/Phase5/release/29fb2c20-5b5f-439f-a3a2-015bd11da5a0/`。配布処理とは別の読み取り専用処理で次を確認した。

- `ready.json` のSHA-256は `bc53a2791e7ae10158a82d63da6daf1962857674a6484a55a709b2d13e832663`。開始、旧版退避、新版配置、照合完了の4記録すべてが同じ値を参照。最新の `snapshot/summary.json` も準備記録に一致した。
- 通常配布先 `apps/runtime-player/dist/win-unpacked` と通常候補 `candidate-nn7Xvj` は各206件が[通常台帳](w4-a.md)と一致。空ディレクトリを含むツリーのSHA-256は両者とも `f19e5b316b1719c241fc64bc739e786464eec8deebdd5d3e2bbe6111b615cbbb`。
- 旧版206件は `held`、予行で戻した旧版、`snapshot/backup` と別復元 `snapshot/restore` の4か所で `eae8723539de2c2f1617f341a91084baa9512b14e959ae9f05cf1f4b0fda09b0` に一致。通常版を実際に切り戻す操作は行っていない。
- Playerデータ2,442件、OBSシーン3件、タスクバーのリンク1件は現物と退避、別復元の3組で一致。リンクのバイナリを独立に読み、対象が通常配布先の `Runtime Player.exe`、作業ディレクトリが同配布先、引数が空であることを確認した。

通常版は今回の作業で起動していない。初回起動時の設定移行、本人と相方の通常起動、入力・Channelの自動開始、正面合わせと左右、設定・Stage、最小化中の継続は本人確認に残る。起動後に設定が変わった場合は、[復旧手順](../../../../../experiments/player-stage-phase5/release/README.md)に従い、変更後の状態を保全してから切り戻しを判断する。
