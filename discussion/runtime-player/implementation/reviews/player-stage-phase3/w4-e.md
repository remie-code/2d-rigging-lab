# Wave 4 E　初回の正面合わせと入力途絶の独立レビュー

**判定　初回合格。** [W3の先行2回で失敗した初回の正面合わせ](w3-e.md)は、今回の隔離版では5回とも成功した。送信を意図的に止めた5回では毎回、前の基準を保って中断し、再試行で更新できた。**W3の失敗原因は未特定**で、通常環境での成功率は推定しない。[合意](../../../architecture/stage-phase3-decisions.md)・[計画](../../orchestration/player-stage-phase3-plan.md)に照らし、今回の製品変更は受信状態と再試行の案内に限った。150 msの中断条件や動作の補正は変更していない。

## 実機記録の再集計

[実機手順](../../../../../experiments/player-stage-phase3/input/w4-calibration.mjs)と `experiments/player-stage-phase3/stage/local/w4-input-0VRIT5/events.jsonl` の全35行を照合した。別プロセス・別slotで5セット。各セットに起動、登録、下表の4試行、終了が1回ずつある。録測1のSHA-256は採用版の台帳と一致し、1,000 ms以上2,150 ms未満の69件を各通常試行で2周した。出力は各slotでBrowser・Spout2ともOFF。送信件数・受信コールバック数・Player内の累計差が全試行で一致し、計2,105件。各行の間隔は試行内の最大値を取り、5セットの最小〜最大を示す。

| 試行 | 結果と校正版 | 送受信計 | 最大送信間隔 ms | 最大受信間隔 ms | mainの10 msタイマーの最大発火間隔 ms |
|---|---|---:|---:|---:|---:|
| 接続直後 | 5/5成功、版2 | 690 | 31.22〜33.65 | 95.97〜148.77 | 91.14〜146.48 |
| 初回試行の終了から2秒後 | 5/5成功、版3 | 690 | 31.35〜31.87 | 31.69〜32.95 | 21.25〜24.27 |
| 操作から約100 msで送信停止 | 5/5中断、版3を保持 | 35 | 27.28〜33.49 | 27.45〜33.45 | 17.24〜25.14 |
| 途絶後の再試行 | 5/5成功、版4 | 690 | 31.18〜31.98 | 31.40〜33.68 | 21.92〜26.51 |

中断時の「最大受信間隔」は停止前に受けた各7件の間隔。最後の受信から失敗通知までの時間は別に153.05〜167.89 msで、全件が監視タイマーによる中断だった。試験は前後の保存ファイルのSHA-256一致と前値維持の案内を検査してから再試行に進む。台帳には検査前後のハッシュ自体を残していない。独立確認では最終保存ファイル5件について対象ID・形式・12軸の有限性を確認した。各終了記録は[終了検査](../../../../../experiments/player-stage-phase3/stage/w3-player.mjs)で子の消滅、正常終了、slotのロック解放を確認した後に残す。全slotでロックは残っていなかった。

### W3との差と判断

W3の `w3-5lPRvP` は入力が途切れた旨を表示し、`w3-xp0r6B` は最大送信間隔31.64 msの初回に失敗、再試行で成功した。両方とも `player-e31Cf0` で、Player側の受信間隔を記録していない。W3最終版 `player-ndlaks` の `w3-mg24Rc` は初回成功。今回の5セットも同じ最終版を指定し、さらに試験用の受信リスナーとタイマーを追加した。隔離版のexe、asar、mainの現物はビルド台帳のハッシュと一致した。実行台帳にはビルドIDやパケットごとの時刻列は含まれない。

今回の初回は5回とも送信間隔より受信間隔が長く、最大は校正中の148.7743 msで中断基準まで約1.23 msだった。タイマーの間隔も延びた一方、受信コールバック自体の最長処理時間は14.62 ms。計測点はElectron mainでコールバックが動いた時刻で、OSに届いた時刻は不明。起動直後にmainでの処理が遅れた可能性はあるが、個々の遅延の発生源やW3失敗時に150 msを超えたかは確定できない。2秒後には既に一度校正しており、待機時間だけの効果も分離できない。

**利用時の推奨**　入力欄で追跡が安定したら正面を向いて0.8秒以上静止する。開始直後に中断したら、追跡が戻ってから「Retry 3D Look Forward」を押す。前値保持の案内があれば以前の基準をそのまま使える。2秒待機を必須にはしない。

## 受信表示とCPU試験

W3の切断後の画面には「No input」と直近のfps・数十ms前という表示が同時に残り、現在も追跡中と誤解し得た。以下の修正は今回の実機計測に使ったビルドより後に入ったため、検証範囲はCPU試験とソース照合まで。

- [セッション状態](../../../../../apps/runtime-player/src/main/controllers/tracking/input-session-state.ts)は受信中だけfpsと経過msを返す。[Controlの整形](../../../../../apps/runtime-player/src/control/control-window-formatters.ts)では値がなければ「Unknown」「None」。切断後は診断内の追跡フレームも消し、最後の送信元や解析履歴を残す。2D用の正規化・正面合わせの計算は従来通り。
- [受信ハンドラー](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.ts)はUDPの最終受信から1,000 msまでは受信中とし、超えた時点で `stale` を一度通知する。[模擬受信器](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.test.ts)で1,001 msへの移行、無通信継続時の重複なし、復帰、再切断、エラー、旧受信器とタイマーの無効化を確認した。別途、先の受信器の起動を保留し、次の受信器の開始後に先の起動を失敗させた。旧受信器の遅着を無視し、新受信器だけが観測を渡した。
- UDP受信の表示と3Dの追跡有効性は別に判定する。3Dでは有効な形式の観測が250 msを超えて届かなければ「No input」になる。[preload試験](../../../../../apps/runtime-player/src/preload/input-profile-three-d.test.ts)は16 ms間隔を模擬し、開始前1件と開始後53件すべてを渡した。タイマーより先に遅れた受信を処理した場合、間隔148.8 msと150 msでは成功、151 msでは中断し再試行可能になった。[画面試験](../../../../../apps/runtime-player/src/control/input-page.three-d.test.ts)で[安定後に再試行する案内](../../../../../apps/runtime-player/src/control/three-d-calibration-status.tsx)と、有効な前値がある場合だけの保持表示を確認した。

## 再現

Windows、Node v24.19.0、Vitest 3.1.4。リポジトリ直下から型検査と録測必須の試験を独立実行し、型検査成功、28ファイル199件全件合格。既存2D連携も含む。実機の再現条件は[入力試験のREADME](../../../../../experiments/player-stage-phase3/input/README.md)を参照。独立レビューでは保存済みの実機記録だけを読み、実Player、Unity、GPU、通常設定、UDP 49983を使用していない。

~~~powershell
node node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json --pretty false
Push-Location apps/runtime-player
$previous = $env:STAGE3D_REQUIRE_RECORDINGS
try {
    $env:STAGE3D_REQUIRE_RECORDINGS = '1'
    node ../../node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=3 --minWorkers=1 src/preload/input-profile-three-d.test.ts src/control/input-page.three-d.test.ts src/main/controllers/tracking src/main/role-composition src/control/control-window-app.stage.test.ts src/control/control-window-degraded.test.ts src/controller-two-d-integration.test.ts
} finally {
    $env:STAGE3D_REQUIRE_RECORDINGS = $previous
    Pop-Location
}
~~~
