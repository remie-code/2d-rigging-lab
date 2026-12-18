# Wave 2 の入力経路の CPU 試験

ルートから PowerShell で実行する。Player、Unity Editor、GPU、実 UDP 受信は使わない。Vitest はリポジトリにインストール済みのものを使う。校正保存先と C# 試験の実行ファイルは OS の一時ディレクトリ内で試験ごとに分ける。

```powershell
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
```

[録測照合](../../../apps/runtime-player/src/main/controllers/tracking/three-d/recordings.test.ts)にはローカルの `experiments/player-tracking-recorder/recordings/{1..7}.json` と `experiments/player-3d-runtime/local/dynamics-pendulum/{input.csv,sources.json}` を読み取り専用で使う。上記の環境変数を設定すると記録の欠落時に失敗する。通常の Vitest では録測一式がない環境でこの試験をスキップする。記録・入力値は出力しない。

各区間で初期化し、原文の SHA-256 を照合して、記録時刻のまま Player の観測から Stage の InputDelivery へ渡す。毎件即時 ACK を返し、7区間の全5,699件（追跡有効5,022件）の時刻、追跡状態、12軸、全表情を採用版 CSV と照合する。区間1で静止条件による失敗と成功も確認する。未校正の観測を使い、録測の中立値はライブ用の正面合わせに流用しない。

[合成入力](../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.test.ts)では ACK 待ち、校正・永続化、切断・切替を確認する。[役割別の試験](../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)では模擬受信器から実際の IPC ハンドラーを通し、2D の正面と 3D の左右別基準を確認する。

[C# 試験](StageInputTests.cs)は Unity 2022.3.22f1 同梱の Mono、UnityEngine.CoreModule、Newtonsoft.Json を参照する。別の配置では `-EditorData` と必要に応じて `-JsonDll` を指定する。親子の時計原点を分け、送出時の年齢、受信から描画までの経過、100 ms と 250 ms の前後、欠測時間、再開、異常入力の棄却を調べる。実際のプロセス間の遅延、描画、配信の試験は別工程で行う。

## Wave 3 の Control と隔離再生

Node 24 でリポジトリ直下から次を実行する。最初の試験は一時ディレクトリと 127.0.0.1 の専用 UDP ポートを使い、合成データだけを送る。Vitest の受信器は模擬で、どちらも Electron と Unity を起動しない。

```powershell
node --test experiments/player-stage-phase3/input/w3-playback.test.mjs
Push-Location apps/runtime-player
try {
    node ../../node_modules/vitest/vitest.mjs run --no-cache src/preload/input-profile-three-d.test.ts src/control/input-page.three-d.test.ts src/main/controllers/tracking src/main/role-composition src/control/control-window-app.stage.test.ts src/control/control-window-degraded.test.ts
} finally {
    Pop-Location
}
```

[既存の preload API からの試験](../../../apps/runtime-player/src/preload/input-profile-three-d.test.ts)は `inputProfile.getStatus` と `onStatusChanged` の整合、同じ追跡状態が続く100件で通知を増やさないこと、正面合わせの失敗・再試行、保存と再起動、選択や子の交換に遅れて完了する保存を確認する。[Input 画面の試験](../../../apps/runtime-player/src/control/input-page.three-d.test.ts)は接続時の操作対象、保存先の表示、一時既定への切替、再試行、操作不可の理由を確認する。

実機再生は [Stage 側の隔離試験](../stage/w3.mjs) の `--models` が [w3-playback.mjs](w3-playback.mjs) を呼び出す。起動前に `prepareTracking` が空の `data/slots/test-<UUID>` に既定値のプロファイルを新規作成し、受信ポートとプロファイル ID を返す。送受信とも 51000〜65535 から明示的に選び、外部送信先や iPhone IP は指定しない。3D 選択後、同一の Node プロセスから `verifyTracking` がプロファイル・入力停止状態・ポートを照合し、既存の受信 API を開く。録測1の 1000〜2150 ms 未満の区間を記録時刻の間隔で2回ループバック再生し、Control の Input 画面で「3D Look Forward」を押す。左右別の保存、2D プロファイルの不変、受信解除後の校正保持を確認する。再起動後の復元は Stage 側が同じ ID で確認する。入力原文と校正値はログに出さない。

Receive port 欄と受信 API に同じ隔離ポートを指定し、応答のポート番号・待受状態・送信先の有無を照合してから `tracking-connected` を記録する。各回の `tracking-attempt` には試行番号、送信件数、最大送信間隔（ms）、校正の結果と版を記録する。最大送信間隔は送信側で測るため、Player 側の受信間隔とは異なり得る。初回の正面合わせが失敗した場合のみ「Retry 3D Look Forward」で同じ区間の再生を最大2回追加する。3回とも失敗したら試験は失敗となる。

`packetCount` は結果の照合時に `input.getStatus()` で取得した受信累計、`received` は前回の照合からの増分。遅れて届いたパケットは次の増分に含まれ得る。`failureCode` は画面の定型文から判別した種類だけを記録する。150 ms 超の空白、不正入力、2 秒の期限超過は同じ文面のため `gap-over-150ms-or-invalid-or-deadline` にまとめ、タイマーによる中断は `watchdog-timeout` と区別する。定型文にない失敗は `unknown` とし、内容は記録しない。

## Wave 4 の初回校正と途絶

[w4-calibration.mjs](w4-calibration.mjs) は [W3 の隔離版検査・終了手順](../stage/w3-player.mjs) と [W4 の登録操作](../stage/w4-dual-common.mjs) を使う。Node 24、隔離版 `stage/local/player-ndlaks`、専用書出し `export/local/model`、録測1と W2 の `sources.json` が必要。パスはこの節では `experiments/player-stage-phase3/` 相対。リポジトリ直下から次の順で再現する。

```powershell
# 起動なしで隔離版、書出しと録測を検査
node experiments/player-stage-phase3/input/w4-calibration.mjs
# GPU の実機試験枠でのみ実行。末尾は独立起動の回数（1〜5）
node experiments/player-stage-phase3/input/w4-calibration.mjs --run 5
```

各回は別のプロセス・slot・プロファイルで配信を停止したまま 3D を選ぶ。Input ページから録測1の静止区間を2周送って最初の正面合わせを行い、送信終了後に2秒待って同じ入力で再試行する。後者は同一プロセスでの再校正なので、待ち時間だけの効果を測る試験ではない。その後、正面合わせのボタンを押して約100 ms後に送信を止める。中断表示と以前の校正の版・保存ファイルの一致を確認し、「Retry 3D Look Forward」を押して新しい版が保存されることを確認する。

計測は試験用の Electron main 内で対象ポートの受信ソケットだけにリスナーを一時追加する。Control への校正状態通知の前後を測り、終了時に解除する。パッケージのファイルは変更しない。`stage/local/w4-input-*/events.jsonl` に残す時刻は各試行の開始からの相対 ms。送信・受信・校正中の最大間隔、受信コールバックの最大処理時間、main の10 msタイマーの最大発火間隔、件数・成否・版を記録する。受信時刻は OS が受け取った時刻から遅れる場合がある。各パケットの内容やアドレスは記録しない。

実行 `w4-input-0VRIT5` では5回とも各通常試行138件、意図的な途絶で7件が送受信一致。初回・待機後・再試行は全回成功し、途絶は全回で旧版を保持した。5回とも終了・slot 解放と子の消滅を確認した。

| 試行 | 最大送信間隔 ms | 最大受信間隔 ms | main タイマーの最大発火間隔 ms |
| --- | ---: | ---: | ---: |
| 3D 選択直後 | 33.65 | 148.77 | 146.48 |
| 2秒待機後 | 31.87 | 32.95 | 24.27 |
| 途絶後の再試行 | 31.98 | 33.68 | 26.51 |

初回には受信とタイマーの両方で間隔が延びた。受信コールバックの最大処理時間は14.62 ms。[CPU 試験](../../../apps/runtime-player/src/preload/input-profile-three-d.test.ts)で16 ms間隔の送信を模擬し、受信コールバックをまとめて遅らせると、148.8 msと150 msで成功し、151 msで途絶の案内と再試行が出た。今回の実機では初回失敗を再現しておらず、W3の失敗原因は確定できない。

受信状態の表示変更は今回の隔離版ビルドの後に入った。[模擬受信器の試験](../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.test.ts)で、最終受信から1000 ms超の単発通知、再開、受信中以外の FPS と経過時間の非表示、切断時の追跡フレーム消去、旧タイマーと旧受信器からの通知抑止を確認する。上の Wave 3 の Vitest コマンドで実行できる。
