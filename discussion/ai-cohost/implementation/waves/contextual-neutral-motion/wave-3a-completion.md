# Wave 3A　場から身体への往復と長時間の連続性

[合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に基づき、場の往復、既存の全演技と長時間運転、Windows の配布と再起動、既存回帰を4名の Gnome が分担した。3A のソース変更は統合試験とその補助。通信の互換性に関する不具合は [1B](wave-1b-completion.md) に戻した。

[独立レビュー](../../reviews/contextual-neutral-motion/wave-3a-review.md)は第2巡で合格。場の往復9件と演技・長時間の3件がチャッピー r844 で合格した。追加の隔離実験5件でも、状態応答の遅延が音声再生を止める現象はなかった。3A は数値と実行記録を扱い、連続映像は 3B が担当した。

## 全 Wave 合格後の配布

2026-12-13 22:54 JST、本人確認用に通常の起動先にも反映した。Player の起動やスロットの使用、追加先の衝突がないことを直前に確認した。通常版の `apps/runtime-player/dist/win-unpacked/Runtime Player.exe` と `resources/app.asar`、portable 版の `apps/runtime-player/dist/Runtime Player 0.0.0.exe` を差し替えた。通常版の残り75ファイルとビルド情報2件は保持した。

自律スロットの `%APPDATA%\@private-2d-rigging-lab\runtime-player\slots\autonomous-default\neutral-motions` に新規19 JSON を配置した。設定・場・記憶・認証・既存の発話演技・モデル・既存ログは変更していない。[実物のハッシュ](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/installed.json)は通常版全77ファイル、portable 版と19作品のすべてが検証済み候補と一致した。

旧版は[全78ファイルの控え](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/backup/)と[取り替えた旧3ファイル](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/displaced/)を保管した。[照合記録・復元手順](../../../../../tmp/contextual-neutral-motion/wave-3a/deployment/README.md)にあるとおり、隔離コピーで途中失敗からの復旧と全件復元を確認した。

本人確認は普段の Player を `--role=autonomousHost` で開き、リポジトリ直下の [start-cockpit.cmd](../../../../../start-cockpit.cmd) から操縦席を起動し直して Channel に接続する。配布時に普段のアプリの起動や終了、場への接続は行っていない。

## 配信・Discord と発話

[場の試験](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-venue.test.ts)は、別プロセスの [Soul](../../../../../apps/soul/agent/src/test-support/contextual-neutral-venue-driver.mjs) で HTTP 経由で場を開き、実際の文脈判定処理と発話処理から同じ WebSocket で [Player](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-venue-fixture.ts) に送る。状態の受理、Player が選んで動き始めた仕草、顔や Stage の値と、Soul に戻った仕草の ID・世代・文脈を診断と SSE で照合した。

試験用の入力軸と、r844 の実際の外部入力37軸の両方で検証した。第2巡でコメント選別にも製品処理を通した。コメント・文脈・演技の判定応答、会話モデルの返事、音声、Discord からの入力は模擬し、認証・記憶・記録の保存先は隔離した。実際の API の精度、実音声、実配信・実 VC は試していない。

- 配信・Discord とも自発 OFF で発話を待たずに姿勢が変わる。配信は確定したゲーム文字と選別済みコメント、Discord は2人が重なって話した時の傾聴を確認した。状態の更新だけで本人の発話は生じなかった。
- 判定の遅延中に発話が始まり、笑いの途中で受けた状態が次の姿勢に反映された。KILL で演技・口・場の状態が解放された。再開時や場の変更後には以前の判定が届いても採用されなかった。判定失敗後の保持と緩和、切断中の未確認表示、無言のままの再接続も確認した。
- 身体なしでも手動発話が完了した。ニュートラル未対応の Player では発話演技も受理される。ニュートラルを送らない構成の Soul では、現 Player の自律動作が単独時のまま続く。比較は同じコードの該当機能を外して行った。

[追加の隔離実験5件](../../../../../tmp/contextual-neutral-motion/wave-3a/venue/README.md)では、聞き手への更新の受理応答を止めても、その間に話し手の更新と発話ストリームの3要求が通り、口と笑いが動いた。再接続の確立を保留すると、ニュートラルの有無にかかわらず返事と音声合成が先に進み、接続後に発話が完了した。身体ありで Player 自体が停止したままの時は、どちらでも合成まで進み、音声再生は始まらなかった。[既存の発話開始条件](../../../../../apps/soul/agent/src/voice/speech-streamer.test.mjs#L280)を維持している。

## チャッピー r844 での継続と復帰

[長時間試験](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-endurance.test.ts)・[Player の試験用配線](../../../../../apps/runtime-player/src/main/role-composition/contextual-neutral-endurance.fixture.ts)・[Soul からの送信](../../../../../apps/soul/agent/src/test-support/contextual-neutral-endurance-driver.mjs)で、実モデルの書き込み軸と自動割り当て、製品の自律ループ・Stage 変換を使った。文単位の発話演技と表情、5母音の口パクを重ねた。記録には再現用の乱数の種と開始時刻を含めた。

| 試験 | 観測したこと |
|---|---|
| [既存の全52クリップ](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/catalog.json) | 対象別の全63組で発話演技の完走と姿勢への復帰を確認。固有表情を持つ46組ではその出力も確認した。 |
| [連続中断](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/interruptions.json) | 63組を順番に650 msで中断し、同じ驚きでも80回続けた。最後の20回の中断点では顔と胴の5軸、Stage 上下・倍率の全7軸がそれぞれ一定だった。 |
| [158分間の自律動作](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/endurance.json) | 単独10分、全36状態を各3分、相方への傾聴と休憩を各15分、切断後の単独10分。60 Hz の568,800フレームで全19件が現れ、持続116回、一時341回。 |

一時動作は同じ ID の連続が0回、同一 ID の最短間隔は32.717秒。341回のうち330回は開始時の Stage 上下と倍率へ戻り、11回は戻る途中で次の姿勢へ移った。各36分ずつの一時動作は集中51回、通常85回、リラックス82回だった。これらは検証用の系列での観測値で、今後の回数を固定する条件にはしていない。

両目が開いた状態が続き、視線の2軸が変わらなかった最長時間は7.983秒。開度0.35未満の瞬きを挟んで同じ視線へ戻る時間も数えると、休憩中の `unwind` で106.900秒だった。3B に長く同じ目標を見る姿勢の観察を依頼した。[再現手順と指標](../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/README.md)にある検証時計で時間を進めた。実時間での処理負荷や全フレームの画像評価は含まない。

## Windows 配布候補と外部定義

[隔離ビルド](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/README.md)から[通常版](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/r-RHK3AU/report.json)と [portable 版](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/r-SjMaqa/report.json)を各7回起動した。14回とも同じ `app.asar` を読み、r844 を開き、正常に終了してスロットのロックを解放した。外部定義を置かない場合、追加後、起動中の重み変更、再起動後、重みの復元、削除後を調べた。起動中に重みを左右で入れ替えても、その起動中は左を選び、再起動すると右へ変わった。別スロットに19件を置くと単独で選択が始まった。

トラッキング役は同じ19件を配置しても Channel と自律動作が起動しない。配布版でのこの試験は UDP 未接続。別に[模擬 iFacialMocap の入力を使った比較](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/replay-Z7N20Z/report.json)で実モデルと製品ソースの入力処理・変換を通し、配布資産の有無で240フレームのモデル出力と Native・Browser Source の Stage がバイト単位で一致した。

通常版の配布単位は [候補](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/b-pcpYAP/stage/)の `win-unpacked` 一式。portable は同階層の `Runtime Player 0.0.0.exe`。[ハッシュ一覧](../../../../../tmp/contextual-neutral-motion/wave-3a/distribution/b-pcpYAP/hashes.json)に両版の照合情報を残した。[配布元](../../../../../apps/runtime-player/assets/neutral-motions/README.md)の19 JSON は実効 `userData` 直下の `neutral-motions` に別途置く。標準の自律スロットでは `%APPDATA%\@private-2d-rigging-lab\runtime-player\slots\autonomous-default\neutral-motions`。発話用の `speech-motions` とは別に管理する。3A の試験では専用の名前付きスロットだけを使った。

## 回帰試験

[実行記録・コマンド・集計根拠](../../../../../tmp/contextual-neutral-motion/wave-3a/regression/RESULTS.md)にある分割実行で、3A 追加分を除いた Player 164ファイル1,153件、Soul Agent 191ファイル2,821件がすべて合格した。Git を使う記憶・移行の試験は専用の一時リポジトリ内で行った。ハードリンクを使う履歴試験は一時プロファイルでサンドボックス外から実施した。

初回は参照ドライバーが任意能力の `intent.neutral` を必須扱いし、未対応のサーバーと接続できなかった。[1B の修正と再レビュー](../../reviews/contextual-neutral-motion/wave-1b-review.md)後、関連9件が合格した。別の再実行で WebSocket 接続が1回失敗し、単独5回と最終試験で合格した。設定移行の反復ではロールの欠落・作成失敗を観測し、追加10回のうち1回は一時ディレクトリの名前変更が `EPERM` になった。最初の失敗の原因は未確定。設定移行14件と、これを含む記憶・移行180件の最終試験は合格した。

リポジトリ直下から今回の追加試験を再実行する場合は次のとおり。実モデルを指定しない場合、全演技と割り込み、場の往復は試験用の入力軸で動作し、158分の試験だけを省く。3A の検証は普段の配布先や実運用スロットを書き換えずに行った。

```powershell
$env:NEUTRAL_MOTION_MODEL_JSON = 'C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
node scripts/check-soul-zone-boundary.mjs
node --test apps/soul/agent/src/cockpit/venue/neutral-venue.test.mjs apps/soul/agent/src/mind/comment-guard.test.mjs
Push-Location apps/runtime-player
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts src/main/role-composition/contextual-neutral-venue.test.ts src/main/role-composition/contextual-neutral-endurance.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
Pop-Location
```
