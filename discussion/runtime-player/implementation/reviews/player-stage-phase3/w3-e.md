# Wave 3 E　Controlの3D正面合わせと入力の引継ぎ

**判定　2回目で合格。初回の保存競合1件は解消。** [計画](../../orchestration/player-stage-phase3-plan.md)・[合意](../../../architecture/stage-phase3-decisions.md)・[入力契約](w0-a.md)・[W2 E](w2-e.md)・[W2 A](w2-a.md)に沿って、`121fa4cd` からの差分と未追跡の実装、試験、再生手順を確認した。独立したCPU試験と、Aが実行した隔離版の記録を分けて示す。

## 初回に見つけた旧プロファイル保存と3D選択の競合

[入力プロファイルのハンドラー](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profile-bridge-handlers.ts)で、保存済みプロファイルの切替には書込待ちの列と選択番号がある。初回の `finishCalibration` はその列を通らず、保存の完了後に一時既定を解除し、校正セッションを消してから操作の世代を取得する。この間に3Dで選び直した設定が取り消され、別の基準で3Dを動かすおそれがある。

Nodeのメモリー内でElectronのIPCとプロファイルの保存先を模擬し、実ハンドラー、実際の2D校正セッション、[3Dの状態管理](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-calibration-controller.ts)で次の順序を再現した。

1. 2Dのフル校正を開始。[既存試験](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-calibration-session.test.ts)の `createFrame` で各項目の必要件数を記録して次へ進める。24項目完了、`canFinish=true` を確認する。
2. `finishCalibration` で開始した `store.saveProfile` を保留し、その間に3Dを接続して `useTemporaryDefaults` を実行する。選択は `temporary-defaults`、3DのプロファイルIDは `null` となる。
3. 保存を完了させ、`getStatus` を読み直す。選択は `saved`、3DのIDは先ほど2Dで作った新しいIDへ変わった。旧操作の応答にも `superseded` が付かなかった。

**修正確認。** 校正の保存とプロファイルの明示選択を `writeSelection` で直列化し、接続・選択・校正の世代と対象セッションで旧操作を無効にした。[入力プロファイル保存部](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-store.ts)は一時ファイルへの書込後に所有者を再確認し、`renameSync` とキャッシュ更新の間に待機を挟まない。

再検証では上記24項目を同じ順で通し、実際の `InputProfileStore` にメモリー内のファイル操作を接続して一時ファイルの書込完了を保留した。解除後も `temporary-defaults`、3DのIDは `null`、旧操作は `superseded=true`。保存前のファイルのバイト列とキャッシュの選択IDは変わらず、一時ファイルも残らなかった。加えて[回帰試験](../../../../../apps/runtime-player/src/preload/input-profile-three-d.test.ts)の追加6件で、旧保存の成功・失敗後の一時既定、明示選択の成功と失敗、新しい2D校正の保持、現行の保存失敗後の再試行が通った。

## それ以外の照合

- [追跡側の組立](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts)は既存受信器の原文を3Dにも渡す。[Stage](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)は現在の子を起動後に接続し、交換の割込みで解除する。旧子の解除通知で新しい接続が外れない。自律側には3Dの追跡入口がない。
- [既存のpreload契約](../../../../../apps/runtime-player/src/preload/input-profile-bridge-contract.ts)に、接続中だけ校正状態を追加。校正姿勢の数値は含めない。[入力プロファイル保存部](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-store.ts)は初読込を共有する。[preload試験](../../../../../apps/runtime-player/src/preload/input-profile-three-d.test.ts)で購読と読出しを照合し、同じ追跡状態の100件では通知が増えず、追跡無効、無通信、再開、切離しで表示用状態が更新された。
- [Input画面](../../../../../apps/runtime-player/src/control/input-page.tsx)の[3D校正欄](../../../../../apps/runtime-player/src/control/three-d-calibration-status.tsx)は未校正、処理中、成功、失敗、読込不能と追跡状態を区別する。[画面試験](../../../../../apps/runtime-player/src/control/input-page.three-d.test.ts)で保存先、前値保持と再試行の表示、操作できない理由を静的描画とコールバックで確認した。破損ファイルの上書きを避け、一時既定に切り替えてやり直せる。
- [3D正面合わせ](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.ts)は失敗時に有効な前値を維持。子の交換に遅れた3D保存は破棄し、保存済みの基準を再起動後も復元できた。[2Dとの往復](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.test.ts)では受信器が1個のまま、接続前の2D正面とプロファイルが変わらず、解除後に2Dの正面を更新できた。

## 独立実行と再現

Windows、Node v24.19.0、Vitest 3.1.4。リポジトリ直下から[入力試験の手順](../../../../../experiments/player-stage-phase3/input/README.md)に2D連携試験を加えた。録測一式を必須とし、型検査は両回成功。初回はVitest 27ファイル185件、Node 2件成功。修正後はVitest 27ファイル192件、Node 4件すべて成功した。増分は保存競合6件と共通Control 1件、Nodeの再試行2件。24項目を通す単発の再現はこの件数に含めない。

~~~powershell
node --test experiments/player-stage-phase3/input/w3-playback.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json --pretty false
Push-Location apps/runtime-player
$previous = $env:STAGE3D_REQUIRE_RECORDINGS
try {
    $env:STAGE3D_REQUIRE_RECORDINGS = '1'
    node ../../node_modules/vitest/vitest.mjs run --no-cache src/preload/input-profile-three-d.test.ts src/control/input-page.three-d.test.ts src/main/controllers/tracking src/main/role-composition src/control/control-window-app.stage.test.ts src/control/control-window-degraded.test.ts src/controller-two-d-integration.test.ts
} finally {
    $env:STAGE3D_REQUIRE_RECORDINGS = $previous
    Pop-Location
}
~~~

[隔離再生ヘルパー](../../../../../experiments/player-stage-phase3/input/w3-playback.mjs)の[試験](../../../../../experiments/player-stage-phase3/input/w3-playback.test.mjs)は空の一時slotと127.0.0.1の専用UDPポートで合成データだけを使った。画面と保存処理は模擬。未準備の宛先、通常ポートの指定、同じ準備の再利用を拒否した。初回成功、失敗後の再試行成功、3回失敗で打切りを確認。各回の件数と最大送信間隔、校正結果の記録、失敗時も受信を閉じることを確認した。独立試験では実Player、Unity、GPU、通常の設定やUDP 49983は使用していない。

## Aの隔離版の記録

[Aの実機手順](../../../../../experiments/player-stage-phase3/stage/w3.mjs)の `--models` が録測1の静止区間を各試行2回再生し、切断後の保持と、別プロセスでの同じプロファイルIDの復元を検査する。`experiments/player-stage-phase3/stage/local/` 下で、次の実行の `events.jsonl` と保存画面を照合した。以下の2回は競合修正前の `player-e31Cf0` であり、修正後の保存競合の根拠は前述のCPU試験。

- `w3-5lPRvP` は失敗。実際の受信設定の記録は53222。切断後の `failure.png` は入力途絶による校正中止と再試行ボタン、受信欄は既定の49983を表示した。Unityの `stage3d.log` に追跡中から古い観測への移行と追跡への復帰があり、未校正のまま終了。送信間隔はこの実行では記録されていない。
- `w3-xp0r6B` は完了。受信欄と台帳は55168。初回138件、最大送信間隔31.64 msで失敗。再試行138件、最大31.39 msで成功し、計276件、校正版2。切断後の `tracking.png` と再起動後の `restored.png` で「Calibrated」「No input」「Saved with profile」を確認した。保存先IDと有効なプロファイルIDが一致し、保存した12軸は有限で左右の眼の値は異なっていた。起動台帳のexe・asar・mainのハッシュはビルドの台帳と一致した。

**修正後の隔離版。** `w3-mg24Rc`（`player-ndlaks`）は受信ポート58638、最初の試行で送信138件、Player受信累計138件、最大送信間隔31.70 ms、校正版2で成功した。受信解除後の `tracking.png` と別プロセスでの `restored.png` はいずれも校正済み・入力なし・プロファイルに保存済みの表示。実行台帳に保持、再起動、復元、両プロセスの終了、完了が揃う。3Dの保存先と選択中のIDの一致、12軸の有限性と左右の眼の差、ビルドと実行台帳の3つのハッシュを再確認した。`out/main/main.js` のSHA-256も実行台帳と一致し、修正後の `writeSelection` と `store.saveProfile(profile, isCurrent)` を含んでいた。実機では通常の校正と復元、CPU試験では保存競合を確認した。

先行2回の初回失敗の原因は特定できない。送信元の最大間隔だけではPlayer側で各パケットを受け取った間隔や校正中の処理時間を確定できない。追加された受信数は照合時点までの累計で、失敗時の分類も画面の定型文が共通の不正入力・空白・期限超過を区別しない。計測追加後も合成4件は成功した。実機での初回成功率は未判定。
