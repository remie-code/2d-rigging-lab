# Wave 1 C　自動受信と動きの左右反転

**独立レビュー2回目で合格。** [設計](w0-c.md)・[合意](../../../architecture/stage-phase5-decisions.md)に沿って、本人の従来の2Dを初期ONで維持し、同じ入力で3Dの顔・肩・視線・横移動が揃うことを確認した。Cの実装は入力・2D担当と3D担当のGnome、確認は別のReview-Sylph。画面操作、通常版への適用、本人の端末での確認は後続Waveで行う。

## 変更と再検査

- `apps/runtime-player/src/main/role-composition/input-subsystem.ts` と `controllers/tracking` で、本人のスロットに `input-preferences.json` を追加。未設定時は自動受信と左右反転ON、UDP 49983、ホスト空。Aの起動箇所から一度開始し、手動停止、読込・bind待ちとの競合、姿変更、終了後の再開を抑止。保存済み設定での再試行と明示設定での一時接続を区別する。相方はUDPを開かない。入力設定の更新は設定窓専用。既存の入力・校正・割当・物理・自律のIPCも送信元と窓の生存を検証する。
- `models/two-d/mapping` はOFF時に校正後の頭横・傾き、横視線、体X・Zだけを反転。`stage-motion` はDの出力から方向を受け、本人の横入力だけを変更する。個別反転、まばたきの開閉、奥行、構図は維持。3Dは `controllers/tracking/three-d` → `stage/three-d` → `apps/player-3d/Unity/Assets/Stage` と通し、元の観測と正面を別々に維持。ON時は校正後の頭Y・Z、両眼平均Y、位置Xの差分だけ反転する。旧子は起動時の能力確認で検出する。
- 初回レビューで発見した2D前傾の二重平滑化とUnity全体の初期化を修正。方向だけを切り替えたフレームで横の履歴を再配向し、上下・奥行・呼吸・瞬き・発話は継続する。古い観測・追跡無効・空入力による2D再校正、読込失敗・一部破損時のプロファイル上書きを防ぎ、再読込と終了時の受理済み保存待ちを追加。再生試験では見つからなかった通信の項目数制限も実通信で検出・修正した。

## 描画と録測

値はON／OFFの順。本人の隔離複製108件と録測のハッシュを照合。2Dはr2242の保存済み割当・構図・Stage Motionを使用。数値はそれぞれの画像の画素座標で、右・下が正。異なる解像度の2Dと3Dで向きの一致を判定した。

| 合成入力 | 2D | 3D |
|---|---|---|
| 頭＋Y | 両眼の中点X 576／503.5、正面541 | 虹彩外縁の中点X 387／332、正面359.5 |
| 頭＋Z | 虹彩の高低差 −54／+49、襟 −11／+7 | 虹彩の高低差 −23.96／+24.25 |
| 眼＋Y | 上まぶた基準の偏位 +8.75／−6.25 | 虹彩外縁の中点X 363／356 |
| 位置＋X | 両眼の中点X 644／439 | 虹彩外縁の中点X 400.5／318.5 |

- [2Dの描画](../../../../../experiments/player-stage-phase5/motion/two-d/run.mjs)は `node experiments/player-stage-phase5/motion/two-d/run.mjs --gpu`、[再集計](../../../../../experiments/player-stage-phase5/motion/two-d/check.mjs)は同階層の `node check.mjs run-XnuUhq`。RTX 4070 SUPER・D3D11で26枚すべて合格。正面は両設定でバイト一致。帽子の白い印は全画像で目線軸の右50 px超。区間2の204番から339番でON時の虹彩高低差は−60→+56 px、襟は−14→+10 px。区間7の272番から998番で視線偏位は+5.5→−5 px。独立レビューでも画素を再集計した。
- [3Dの再生と実通信](../../../../../experiments/player-stage-phase5/motion/three-d/README.md)は `replay-lqsincpf` と `live-bMhWCH`。録測7区間5,699件、有効5,022件で観測と対象外の成分を保持。ONで同じ区間2の肩高低差R−Lは−43.54→+45.17 mm、区間7の眼Yawは−8.45→+4.88°。帽子の印は正面でX 421.48を維持。タイと衣装の投影の重なりは両設定とも0/834。OFFの3表はPhase 3と一致。1,501画像中582枚が完全一致し、画像ごとのRGB平均絶対差は最大0.001516階調。独立レビューで `python -B check.py replay-lqsincpf` とCSV再集計、実通信ログで校正revision 1のままOFF→ON→OFFを確認した。
- 2Dは姿勢ごとの静止画。3Dは再生専用版で画像、隔離版の親子通信で方向切替を検査した。実機UDPからOBSまで通した連続描画の試験は含まない。

## 検査と配布候補

入力・2DのVitest 38ファイル269件、3Dの5ファイル99件、Player型検査、Unityの通信・ホスト・身体結合試験が合格。件数は実行単位で重複の可能性がある。専用UDPの二重待受拒否・解放・再試行と手動停止、設定移行、送信元、校正読込・保存、個別反転併用と切替を含む。再レビュー後に追加した2件は同じ観測の再送と手動停止、終了時の保存待ちの統合試験で、製品コードに追加変更はない。

入力・2Dの再現は `apps/runtime-player` から行う。

~~~powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/controllers/tracking/input- src/main/role-composition/input-subsystem src/main/models/two-d/mapping src/main/stage-motion src/main/dynamics-tuning-bridge-handlers src/main/physiology-bridge-handlers src/preload/input-profile-three-d src/preload/input-preferences
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
~~~

Unity 2022.3.22f1 で `apps/player-3d/build.ps1` の `-Replay`、`-Isolated`、通常候補を直列実行。以前の作業用候補149ファイルを複製・照合後、`apps/player-3d/local/build` に通常候補130ファイルを生成し、Eへ照合情報を共有した。通常版の起動・インストール先への反映なし。

| `Assembly-CSharp.dll` | SHA-256 |
|---|---|
| 再生 | `DAC53AA3E385A31EECD8D8F84D2CAC8667C0EA24FC924747E2481B9D89B56BAC` |
| 隔離 | `64070F431725545EAE4E7194E1345F969BD035141677ED89938FE75F689CF7FB` |
| 通常候補 | `FC4FEE72B4F362BFE0EF452919EC10A0887227A1E701333FE3402FD080A84645` |
