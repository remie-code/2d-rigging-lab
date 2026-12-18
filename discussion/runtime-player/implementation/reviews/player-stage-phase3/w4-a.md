# Wave 4 A　切替、異常終了と復旧の独立レビュー

**判定　W4bで合格。** 初回は別送信者が名簿を保持している状態で3Dの子を強制終了すると、Spout2の不整合がプレビューの復旧も阻んだ。修正版では同じ受信プロセスで再取得できた。通常切替の無表示は最終試験で約4.45秒、約4.54秒。名簿上限変更への追加対処と急死時の案内変更はW5の候補版に引き継ぐ。

[計画](../../orchestration/player-stage-phase3-plan.md)、[合意](../../../architecture/stage-phase3-decisions.md)、[W0の契約](w0-a.md)、[W3の統合](w3-a.md)を基準とした。独立実行はCPU試験と保存済みの記録・配布物の読取に限定。Player、Unity、送受信機は起動していない。以下の実機記録は各担当の隔離試験から採った。台帳の置き場は `experiments/player-stage-phase3/stage/local/<試験名>/events.jsonl`。

## 製品と試験

- [RuntimeSession](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-session.ts)は致命的な失敗で受付を閉じ、すべての保留要求を拒否する。[RuntimeChild](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-child.ts)はIPCを閉じて子の自発終了を待つ。出力許可前の起動中は猶予なし、稼働・停止中は停止期限と1秒の短い方。超過時は所有する子だけを終了し、exitの確認まで停止Promiseは完了しない。通常停止はOFF応答、stopped応答、exitの三つを要求する。通常の3秒の停止期限が、異常時の猶予と強制終了確認まで含む総時間の上限になるわけではない。
- `apps/runtime-player` で `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --no-cache --maxWorkers=3 --minWorkers=1 src/main/stage/three-d` を独立実行し、3ファイル60/60件合格。pnpmのバージョン準備がsymlinkのEPERMで止まったため、既存のVitest 3.1.4を使用。[実子38件](../../../../../apps/runtime-player/src/main/stage/three-d/three-d-runtime.test.ts)には、送信中の致命通知からEOFで解放、解放しない子の回収、停止中のエラーからEOFで解放の3件を含む。子はNodeのfixture。ほかにwire 9件と[配布検査13件](../../../../../apps/runtime-player/src/main/stage/three-d/packaging.test.ts)。試験担当の先行全体集計は206ファイル1,720件合格、実モデル未指定の2件スキップ、型検査成功。
- [配布検査](../../../../../apps/runtime-player/scripts/check-spout2-resources.mjs)の単体試験では正しい通知のハッシュを模擬している。そこで、実際の `player-GUbcXZ` のexe・asar・main（SHA-256先頭 `5a9da674`、`8c5f55fc`、`16097ca4`）、stage3d 130点・spout2 2点を台帳と独立照合した。両方の隔離検査に合格。両SDK通知ともSpoutFrameCount.cppを含み、改行をLFに揃えたSHA-256は `251b75ad4ae79cca7cfab4745cdb8d6d981fffd67ccde748c9f2f22be45919be`。通常版の起動試験は含まない。
- 親が消えれば親側の強制終了処理は動かない。[Windows用StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs)は[通信スレッド](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageTransport.cs)が切断を検出し、3秒後も未解放なら当該プロセスを終了する。[CのParentLoss試験](../../../../../apps/player-3d/tests/transport/TransportTests.cs)は実ループバックで親を切断し、主ループを進めず100 ms後には未発火、5秒以内に代替処理が1回、正常解放なら0回を検査する。ソースを確認した。実Unityの全スレッド停止と親急死の併発は対象外で、Windows Jobによる終了連動は確認していない。

## 故障時の実機台帳

[試験](../../../../../experiments/player-stage-phase3/stage/w4-fault.mjs)は[Player起動手順](../../../../../experiments/player-stage-phase3/stage/w3-player.mjs)で隔離用のハッシュ・名簿キー、専用のuserData・slot・役割・PID、入力idleを確認する。破損は試験用のコピーだけ。[強制終了の手順](../../../../../experiments/player-stage-phase3/stage/w4-fault-owner.ps1)は固有のコピーにあるexe、ロック、親子関係、slotのログとセッション引数を照合し、開いたハンドルで対象だけを止める。後始末用のReapは親の消滅後も実行可能で、子の照合を残す。

**単独時は復旧した。** `player-GUbcXZ` の `w4-fault-ptgbKJ` は59.104秒。実行ファイル欠落とbundle改変（SHA-256先頭 `f2d1131b` → `6a742957`）の各回に表示なし、保存は2Dのまま。元に戻して再試行後は子33480で表示。次の起動中に子21088を確認して2Dを再選択し、先行要求はsuperseded。続く5要求も先頭4件はsuperseded、最後の2Dのみloaded。連打はControlのpreload API経由で行った。

送信中の子53460を強制終了（exit −1）すると、表示なし、保存は3Dのまま、送信名は不在。再試行で子28232と同名・1080×1920・DXGI 28の送信が復帰。次に親52172だけを強制終了すると子は99 ms以内にexit 0、送信名は不在、追加回収なし。強制終了直後にはslot.lockが残った。同じslotの親47652で再起動すると子18232と送信が復帰した。OFFと正常終了後に保存済み選択の3D UUID、出力設定false、ロックと送信名の不在を確認した。

**隣の送信者があると復旧しなかった。** `w4-fault-xCLC5O` は別名の64×48の送信者46056を残して子29988を強制終了した。隣は送信を続けたが、元の名前はinspectが終了コード1で `Missing or inaccessible Spout sender information` を返した。再試行してもdisplayedModelIdはnull、Spout2はerror。隣も閉じると両名の不在を確認できた。実体を照合できない名簿の項目は削除せず、旧子の終了確認後にはプレビューと他の出力を復旧できるようにする必要がある。

## 2人同時・通常切替

[2人同時試験](../../../../../experiments/player-stage-phase3/stage/w4-dual.mjs)の初版 `w4-dual-1qlQKa` は74.655秒。本人の2Dはrevision 2242、相方の2Dは844、本人の3DはW3再出力版。別PID・別slot・別送信名で実行した。 [出力4通り](../../../../../experiments/player-stage-phase3/stage/w4-dual-output.mjs)は同じ3D子26348で順に両方OFF、Browserのみ、両方ON、Spout2のみ。受信台帳 `run-iNpDpo` でSpout2が無効な2通りと最後のOFFは不在、有効な2枚はSHA-256がW3の3D静止画と一致した。

[常駐受信の再検算](../../../../../experiments/player-stage-phase3/frame/w4/recheck.mjs)の `verifyRun` を `run-GOmvmf`、`run-T03uFA`、`run-yougYf` に対して独立実行し、保存された集計と全項目一致した。本人側の受信プロセス45264は同じ送信名を接続番号1→2→3で再取得。各時点の保存画像は1080×1920・DXGI 28、W3の参照に対してRGBA・白黒合成とも差がある画素はゼロ。髪の領域の半透明画素は2Dで507、3Dで338。Browserは3D中の既存・新規・再読込・再接続で各2,073,600画素のRGBAがゼロ。既存タブは移動1回、2D復帰前後の画像は同じハッシュ。

| 初版の切替 | クリック直前の印から旧画の最終観測 | 不在検出から新画 | 旧画の最終観測から新画 |
| --- | ---: | ---: | ---: |
| 2D→3D | 17.654 ms | 4,256.947 ms | 4,261.501 ms |
| 3D→2D | 22.959 ms | 4,579.586 ms | 4,583.593 ms |

空白中は送信名が不在。新しい接続で旧画の再出現は検出されなかった。連続観測は16×24点の標本と保存した個別の全画素で調べている。受信側での時間であり、OBSの表示や毎フレーム全画素についての保証はない。

本人31560を閉じて5592で再起動する間も相方53484のWebSocketは1接続で、計1,158件の更新、最大間隔330.776 ms。相方の受信46564は本人終了後まで同じ接続で、標本の変化232回（103、101、28）、保存4枚が異なり、ポーリングの最大間隔は16.316 ms。相方を閉じた前後で本人の受信50740は2Dを保持した。両者の最終選択UUIDと各2Dの登録、全3回の正常終了、ロックと両送信名の不在を確認した。間隔の数値は動作確認中の観測であり、定常fpsはW5で評価する。

## 修正版の独立確認

[Fの出力経路](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.ts)は初回検査に成功した同じ `inspect-live` を維持し、Stageが旧子の終了を確認した後に限り、その検査プロセスに回復を要求する。[ヘルパー](../../../../../apps/runtime-player/native/spout2/sender.cpp)は保持した対応情報を名簿のロック中に再照合し、該当する共有領域が他に保持されていない場合だけ該当名を除去する。照合できなければ、同名で送信する前に不在を再確認する。

導入時の配布検査は `inspect` のみの旧ヘルパーも許可していたため指摘した。修正後は `inspect-live` の終端NULまで必須。先のCPU試験を再実行し、旧機能のみ・似た名前のみを拒否する2件を含む**3ファイル62/62件合格**。旧版実体の拒否と `player-lJcaCa` の隔離検査成功を両方確認した。新しいexe・asar・main・ヘルパーのSHA-256先頭は `10771b3c`、`15ee1ff0`、`0332d25c`、`7091297c`。台帳の両リソース計132点は全て一致。W3共用の起動スクリプトとW4のmjs計6本は `node --check`、PowerShellの所有確認は構文解析でエラーなし。別途、試験担当からPlayer全体の最終集計は206ファイル1,739件合格、先と同じ2件スキップ、型検査成功との報告を受けた。

**隣接時の再試行が復旧。** 修正版の `w4-fault-zPQa3W`（25.655秒）は子30716を強制終了、検査役14920はexit 0。64×48の隣の送信者を維持したまま本人の名前だけ不在を確認し、同じ登録UUIDでRetry後に子39188・プレビュー表示・Spout2 runningを確認した。受信24668（`run-0HpAvt`）の接続1と2で強制終了前と復帰後のRGBAはどちらもW3参照のSHA-256 `60366ede…` と一致。Player終了後も隣は存在し、隣も終了後は両名とも不在。設定のONは維持し、ロック・子・検査役の残留、追加の回収はなかった。

**単独時の再確認。** `w4-fault-zU5hQo`（57.502秒）で再度、欠落と破損では保存の2Dを保って表示を空にし、復旧後は子6000を起動。起動中の子37048の選択を取り消し、連続要求5件は最後の2Dだけが表示された。子47020の強制終了後に送信名が消え、子32132で再取得。親32180だけを強制終了すると120 msで子32132はexit 0。両回とも検査役（33644、53140）はexit 0。残ったslot.lockを同じslotの親25352が再取得し、子45404と送信が復帰した。OFF後に送信名は不在、正常終了後にロックなし。保存ファイルも同じ3D UUIDと出力OFFを確認した。

**起動中と交換中の終了。** `w4-fault-y7YkIc`（30.567秒）で親27708が3Dと送信ONを保存。親18216で3D復元中（loading、表示なし）にControlを閉じた。次の親33788で3Dと送信を復元後、2Dへ移り、3Dを再要求した。子52652が出現し、loading・表示なし・保存は2Dの時点でControlを閉じた。全3回ともexit 0、送信名・ロック・子・検査役の残留なし。最後の保存は2Dで送信設定はON。

**2人同時の再確認。** `w4-dual-gRFuVu`（76.127秒）で出力4通り（`run-lgdLES`）と、常駐受信の本人50828・相方33396・本人再起動後51888を照合した。リポジトリ直下で `node experiments/player-stage-phase3/frame/w4/recheck.mjs run-LgkfNi run-vbcPhH run-jrjIMK` から呼び出すのと同じ `verifyRun` 関数で独立検算。保存した本人のSpout2画像は4通りでの有効な2枚が3D参照と一致。常駐時の5枚は該当する参照に対してRGBA・白黒合成の全画素が一致した。3D中のBrowserも4回すべて全画素が透明黒。相方のWebSocketは1,170件、最大間隔291.383 ms、Spout2は同じ接続で標本変化142回（53、61、28）、保存4枚とも異なり最大ポーリング間隔17.377 ms。本人30408を閉じても相方9276が動き続け、本人51108で再起動後は相方を閉じても本人の2Dを維持した。両方の2D保存UUIDとロック不在、終了3回ともexit 0、両名の不在、後始末の失敗0件を再確認した。

| W4bの切替 | クリック直前の印から旧画の最終観測 | 不在検出から新画 | 旧画の最終観測から新画 |
| --- | ---: | ---: | ---: |
| 2D→3D | 18.073 ms | 4,446.305 ms | 4,450.935 ms |
| 3D→2D | 37.169 ms | 4,544.632 ms | 4,548.564 ms |

「新画」はモデルが映った最初の画像を指す。W4bの2D→3Dだけは最初の受信と異なった。`run-LgkfNi` の10 MHzのQPCで、不在検出から4,427.710 ms後に接続2の最初の `image-3.rgba` を受信したが、8,294,400バイト全てゼロだった。そこから18.595 ms後の `image-4.rgba` で3Dモデルが映った。表の4,446.305 msはこの透明黒の区間を含む。クリック直前の印からは初受信4,450.414 ms、初回のモデル表示4,469.008 ms。復路は接続3の `image-6.rgba` で最初から2Dが映り、初版でも往復とも最初から新モデルが映った。

報告のあった全体試験でスキップした2件は、試験担当が隔離済みの相方revision 844を使って補足実行し、対象2ファイル計13件すべて合格。先の集計と重なる11件は加算しない。

## W5に引き継ぐ変更と再現手順

- W4bのヘルパー `7091297c…` は、名簿作成後に外部設定MaxSendersを減らした場合の保護を含まない。既存名簿の先頭部分だけを詰めると後続の登録が見えなくなる懸念がある。Fが上限直後の登録があれば回復を拒否するよう追加した隔離版（SHA-256先頭 `c6947662` を独立確認）をW5で取り込む。
- W4bで表示中の子が急死した際に、登録ファイルを確認する案内が出た。[修正後のStage](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts)では表示中の現行世代に限り通常の例外を接続終了とRetry Selectionを案内する固定文に変換する。ファイルの読込失敗、起動失敗、専用エラーは従来の個別診断を保つ。[統合試験](../../../../../apps/runtime-player/src/main/stage/selection/stage-three-d.integration.test.ts)を単独で `--no-cache` 再実行し14/14件合格。内部パスを含むエラーを表示に出さず、RENDER_FAILEDの診断は維持し、入力解除から再試行まで確認した。W4bの実機台帳はこの変更と上記ヘルパー変更の反映前で、変更後の実機確認はW5に残る。
- 隔離版と隔離データを用意し、リポジトリ直下で `node experiments/player-stage-phase3/stage/w4-fault.mjs player-lJcaCa` 相当の事前検査後に、末尾に `--neighbor`、`--run`、`--quit` を一つずつ付ける。2人同時は `node experiments/player-stage-phase3/stage/w4-dual.mjs player-lJcaCa` で事前検査し、`--run` を付ける。実機は各試験を直列に実行する。W5で別版を使う際は、その版の検証済みヘルパーのハッシュを照合する。新フックは初版を拒否するため、初版の確認は保存台帳から行う。
