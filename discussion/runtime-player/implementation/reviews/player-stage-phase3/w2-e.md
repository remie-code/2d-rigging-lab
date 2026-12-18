# Wave 2 E　3Dの観測・正面合わせ・受信の独立レビュー

**判定　初回合格。** `121fa4cd` からの変更と未追跡の実装・試験を含めて確認した。[計画](../../orchestration/player-stage-phase3-plan.md)と[合意](../../../architecture/stage-phase3-decisions.md)に対して、Playerの既存受信から送出まで、Unity側の入力受理から描画時の読出しまでをそれぞれCPUで確認した。実プロセス間を通した判定はC・Aの統合試験に分ける。

## 契約と実装

- [W0 A・E](w0-a.md)・[W1 A](w1-a.md)の通り、[受信ハンドラー](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.ts)は既存の診断処理に入る直前に `performance.now()` を取り、原文と時刻を[入力の組立部](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)に渡す。3Dの分岐は追跡側だけにあり、2Dモデルの有無に依存しない。UDP待受の追加はない。[正面合わせの受付](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profile-bridge-handlers.ts)は3D接続中だけ切り替わる。模擬受信器1個を使った往復で2D用の正面と保存済みプロファイルの内容が保たれ、解除後は2Dの正面を更新できた。
- [観測の解析](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/observation.ts)は追跡状態の原値0・1だけを真偽値にし、表情から外す。頭・位置・左右の目の12軸は原軸の度とm、表情は必須14成分と追加分を100で一度だけ割る。重複、必須の欠落、非有限、範囲外は送らない。解析上限は原文4,096文字、表情256件、各名前は英数字と下線の64文字まで。録測全件が通った。重み・ベクトルの型、名前、値域と必須成分が[受信側](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageInputInbox.cs)と一致した。
- [採用版](../../../../../experiments/player-3d-runtime/Assets/RuntimeSession.cs)と[正面合わせ](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/front-calibration.ts)を照合した。先頭からの最短角差の大きさ8度、距離4 cmまでを許し、800 ms以上かつ10件以上で頭の角差平均と位置・左右各眼の平均を得る。±179度の往復は180度になった。無効・不正・150 ms超の空白・切断で中断し、2秒の期限も設ける。試験の無入力タイムアウトでは空白の監視が先に働くため、2秒の境界自体はコードで確認した。
- [状態管理](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.ts)はプロファイル切替で旧基準を無効化し、読込元の同一性で遅着を防ぐ。接続直後のプロファイル確定までは送出を保留する。切替で無効化したときと、有効な基準を適用したときに版を進める。失敗した再校正では前値・版を保つ。一時既定はメモリー内に限定し、[保存](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/calibration-store.ts)はslot配下でプロファイルIDのSHA-256をファイル名に使う。保存中の試行を再確認してから同じディレクトリで置換し、次の待機を挟まず反映する。読めないファイルは上書きしない。
- [送出側](../../../../../apps/runtime-player/src/main/stage/three-d/input-delivery.ts)は送信中1件と未送信の最新1件を保持する。切替・校正反映・切断時に未送信分を破棄し、送出時の経過時間を付ける。再接続で観測番号を巻き戻さない。[Cの通信処理](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageTransport.cs)は外側を含む14項目を確認し、受信を反映してから通信番号にACKを返す。重複キーの検査は[共通JSON読込](../../../../../packages/stage3d-format/Runtime/StageJson.cs)が担う。入力のフォルダーと2本のスクリプトのmetaに付いた3個のGUIDはUnityのAssets内で重複しなかった。
- [W0 D](w0-d.md)と[動作の契約](../../../../../experiments/player-stage-phase3/motion/contract.md)に対して、[入力フレーム](../../../../../apps/player-3d/Unity/Assets/Stage/Input/StageInputFrame.cs)は観測・左右別の基準・新着・欠測秒を分けて渡す。読出しは最新1件。重複番号、逆順、観測時刻の後退で受信時刻を更新しない。送出時の年齢と子での経過が計100 msを超えると古い観測、最後の受信から250 ms超で無通信とする。新鮮な追跡無効と区別でき、古い観測では復帰しない。最後に新鮮な有効観測を読んだときの受信時刻から送出時の年齢を引いて欠測の起点とする。親子間の時計原点は混ぜない。[Dの入口](../../../../../apps/player-3d/Unity/Assets/Stage/Motion/StageMotion.cs)が校正の有効性・版と追跡状態・新着を分けて参照することもコードで確認した。

## 独立実行と再現

Windows、Node v24.19.0、Vitest 3.1.4、Unity 2022.3.22f1同梱のMonoと参照DLLを使用。[手順と必要なローカルファイル](../../../../../experiments/player-stage-phase3/input/README.md)に従い、リポジトリ直下から次を実行した。Unity Editor、Player、GPU、実UDP待受は使用していない。録測と比較元は読取専用、設定と試験用実行ファイルは一時領域に限定した。

~~~powershell
pwsh -NoProfile -File experiments/player-stage-phase3/input/test-input.ps1
node node_modules/typescript/bin/tsc -p apps/runtime-player/tsconfig.json --noEmit --pretty false
Push-Location apps/runtime-player
$previous = $env:STAGE3D_REQUIRE_RECORDINGS
try {
    $env:STAGE3D_REQUIRE_RECORDINGS = '1'
    node ../../node_modules/vitest/vitest.mjs run --no-cache src/main/controllers/tracking src/main/role-composition
} finally {
    $env:STAGE3D_REQUIRE_RECORDINGS = $previous
    Pop-Location
}
~~~

| 確認 | 結果 |
|---|---|
| Player型検査とVitest | 型検査成功。22ファイル150件全件合格、スキップなし。[模擬受信とIPC](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)、[異常・校正・切替](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.test.ts)、既存の2D回帰を含む |
| [録測照合](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/recordings.test.ts) | 7区間の原文のSHA-256を照合し、各区間を初期化して原文から実際のInputDeliveryの書出しまでを通した。毎件即時ACKで5,699件、有効5,022件、無効677件。採用版CSVの時刻・追跡状態・12軸・全表情と一致。区間3で無効、4・7で復帰、1で正面合わせの失敗と成功を確認 |
| [C#受信試験](../../../../../experiments/player-stage-phase3/input/StageInputTests.cs) | 時系列・欠測・復帰・最新値の保持と異常55例の棄却に合格。送出時30 msと受信後70 msの計100 msは有効、翌1 msで古くなる。送出時75 msと受信後30 msでは新着でも復帰しなかった |

追加でNodeのメモリー内でファイル操作を置き換え、実装の `ThreeDTracking` と `CalibrationStore` を使って保存競合を確認した。再現するには90 ms間隔の静止10件でAの頭角2度を保存し、Aの7度への再校正で2回目の一時書込の完了を保留する。二重開始が拒否されることを確認し、Bへ切替、Bで4度を保存してから保留を解放する。Aの再校正は中止、一時ファイルは残らず、Bから4度、Aへ戻して2度を取得した。この追加確認は単発で、上の150件には含めていない。

## 残る確認

送出から子の受信までの通信時間は年齢に含まれない。C・Aの実プロセス試験でACKの遅れと送出・受信・描画間の滞留、追跡無効と無通信からの復帰を測る。Dとの実際の演技、比較画像、受信性能は別判定。Wave 3ではStageが準備済みの子へ接続し、交換・終了時に解除すること、未校正・読込失敗・入力期限超過の表示と再試行をControlから確認する。
