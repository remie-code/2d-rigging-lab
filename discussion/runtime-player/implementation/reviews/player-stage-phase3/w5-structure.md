# Wave 5　Player と 3D Runtime の独立構造レビュー

**構造は初回合格（1 / 1）。製品コードの修正要求はない。** Stage の起動、モデル交換、形式別の入力・描画、送信権の移動を実ファイルから追えた。最も迷ったのは、3D でも交換順序を決める場所が `runtime-export-loader/` にあり、`stage-output.ts` だけでは 3D の送信先が分からない点。比較図にはこの二つの分岐を明示したい。候補版の性能・実配信・更新後の比較図の判定は別に扱う。

## 初見でたどった順序

実装に参加していない Review-Sylph が、作業ツリーの一覧、ソース、ビルド設定を先に読んだ。その後に設計、比較図の旧記述、前回レビュー、試験と保存ログを照合した。以下の相対パスは [apps/runtime-player/src](../../../../../apps/runtime-player/src/) 起点。Unity 側は [apps/player-3d/Unity/Assets/Stage](../../../../../apps/player-3d/Unity/Assets/Stage/) 起点。

### 1. どちらを起動するか

`apps/` に二つの Player が見えたので、最初に [runtime-player/package.json](../../../../../apps/runtime-player/package.json) の main と extraResources を確認した。Electron から Unity を同梱する関係がここで分かる。`main/main.ts` → [runtime-player-main.ts](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) → [stage/runtime-player-stage.ts](../../../../../apps/runtime-player/src/main/stage/runtime-player-stage.ts) と進むと、役割とスロットの決定、ロック取得、保存先変更の後で Stage が一つ作られる。初期化は ready 後。最上位の `src/stage/` は 2D 表示側。プレビューを閉じても Stage の寿命は続く。

終了を追うときは `dispose` だけでは足りない。`before-quit` で配布と新たな交換を止め、入力停止、保存、モデルの `shutdown` と出力の解放を待つ。`will-quit` で窓まわりを片付け、Channel の停止を要求し、main がロックを返す。3D 子の終了確認は後述の `release` にある。

### 2. どこで姿が切り替わるか

[stage-model.ts](../../../../../apps/runtime-player/src/main/stage/stage-model.ts) の `onThreeDLoaded` と `onTwoDPresented` から登録元を逆引きした。意外だったのは、[runtime-export-load-workflow.ts](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) が両形態の要求順、世代と確定処理の直列化を担うこと。`stage-character.ts` の `registeredTarget` が 3D 用の `prepareThreeD` を返す。取消・非対応で退けた要求は交換を始めない。受け付けた時点で旧入力先と送信を切り離し、旧モデル解除と子の停止を待つ。古い結果は `isCurrent()` で除外する。

| 経路 | ここから形式固有になる |
|---|---|
| 2D | `loadDirectory` から割当・差分・揺れ等を適用し、Window に 2D の payload を渡す。プレビュー、Browser、専用 Spout2 描画窓がそれぞれ `runtimes/two-d/renderer/` を呼ぶ |
| 3D | manifest を再検査し、[stage-three-d.ts](../../../../../apps/runtime-player/src/main/stage/three-d/stage-three-d.ts) が 2D 窓を隠し、子を起動する。`runtime-session.ts` と `runtime-child.ts` が制御・プロセスを担当。子の準備、出力設定、構図適用と追跡接続を経て選択を記録する |

Unity では [StagePlayer.cs](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StagePlayer.cs) に単体描画の経路もある。`Editor/StageBuild.cs` の `STAGE_HOST` と起動引数 `-stagePort` を確認して、Player 連携時は [StageHost.Update](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) へ進むと分かった。受信、身体の更新、描画、必要時の送信がこの順に並ぶ。プレビューの × は非表示にし、同じ子で描画を続ける。

### 3. 入力はどこまで共通か

[input-subsystem.ts](../../../../../apps/runtime-player/src/main/role-composition/input-subsystem.ts) を起点に、Tracking Host の `input-bridge-handlers.ts` から iFacialMocap の UDP 受信器へ戻った。同じ受信イベントで記録した生データと時刻が `tracking.observe` に渡り、2D のパラメータ発行処理も呼ばれる。3D の [observation.ts](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/observation.ts) は元のパケットを独自に解析する。受信口は一つだが、機器を追加する際はこの解析も点検が必要になる。

3D の正面合わせは `controllers/tracking/three-d/` 内で入力プロファイルに対応付ける。子と接続したときだけ観測と校正を送り、`stage/three-d/input-delivery.ts` は応答待ちの間に最新一件を残す。ループバック TCP の先で `Transport/` → `Input/` → `Motion/StageMotion.cs` と進み、顔、身体、髪、タイへ分かれる。新しい身体表現を足す場所と機器を増やす場所を区別できる。自律用の構成には `threeDTracking` がなく、登録済みの 3D を選ぼうとしても既存の 2D 演技を維持する。

### 4. どの映像を誰が送るか

`main/stage/stage-output.ts` の配布先に Unity が見当たらず、Stage の組み立てに戻って [output-manager.ts](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts) の `setRuntime` を追った。Stage が出力の希望、枠、送信名を管理し、実際の描画・送信を切り替える。

- `outputs/browser-runtime.ts` は ON 中の接続先を維持する。3D 中はモデルを消して枠を伝え、2D に戻ると現況を再送する。OFF は経路自体を止める。
- [runtime-spout2.ts](../../../../../apps/runtime-player/src/main/outputs/spout2/runtime-spout2.ts) が旧送信の停止と名前の空きを確かめる。2D は専用窓と `apps/runtime-player/native/spout2/` のヘルパー、3D は Unity の `Output/StageSender.cs` と `apps/player-3d/native/` のプラグインが送る。3D 時も Player 側ヘルパーが共有テクスチャを検査する。異常終了時に同名だけを根拠に他者の登録を消さない。
- `shared/stage-frame.ts` と Unity の `Contract/StageFrame.cs` が論理範囲と画素寸法を区別する。スロットの `outputs/frame.json` に配信枠を保存する。一方、`main/stage/framing/` はモデルごとの位置・倍率を扱う。この二つは名前が似ており、保存先を追うときに読み分けが要る。

### 5. 登録するモデルと配布するもの

Control の `selection/character-selection-panel.tsx` → `main/stage/selection/character-bridge-handlers.ts` で、2D はフォルダー、3D は `model.stage3d.json` を選ぶ。登録と表示は別操作。共有の [character-registry.ts](../../../../../apps/runtime-player/src/main/characters/character-registry.ts) は種別、実ディレクトリ、packageId の組を照合する。**manifest の modelId は登録簿の packageId に対応する。** Stage が選択・構図を保存するキーは登録簿側の別の modelId。bundle の SHA-256 は内容の検証に使う。同じ登録で再出力後の構図が戻る理由をここで確認できた。

制作側の [stage3d-exporter](../../../../../packages/stage3d-exporter/Editor/) と再生側が [stage3d-format](../../../../../packages/stage3d-format/Runtime/) を参照する。Electron の [梱包前検査](../../../../../apps/runtime-player/scripts/check-stage3d-resources.mjs) は通常版の Unity 一式と Spout2 ヘルパーを確認し、Unity 配下へのモデル書き出し混入を拒否する。開発中の 2D 起動と、両方を同梱する Windows 配布物の作成では必要な資源が異なる。

## 設計・試験との照合

[責務](../../../architecture/stage-and-runtime-boundaries.md)、[保存単位](../../../architecture/stage-phase2-decisions.md)、[Phase 3 の決定](../../../architecture/stage-phase3-decisions.md)、[Wave 5 の計画](../../orchestration/player-stage-phase3-plan.md)に照らし、上の 5 項目とも適合。[Phase 2 の初見レビュー](../player-stage-phase2/w4-structure.md)で未確定だった形式選択、入力先、子の寿命、送信の切替が個別に追える。既存の 2D 契約を残し、3D に限って子を接続する実装は現範囲で妥当。汎用の機器・Runtime 登録機構は設けていない。

| 確認した試験コード | 対応する既存結果 |
|---|---|
| `stage/selection/stage-three-d.integration.test.ts`、`runtime-player-main.test.ts` | [選択・終了](w3-a.md)、[異常終了後の案内を含む追試](w4-a.md)。後者の Stage 統合試験は 14 / 14 合格 |
| `role-composition/input-subsystem.test.ts`、`stage/three-d/three-d-runtime.test.ts` | [正面合わせと途絶](w4-e.md)、[子の回収](w4-a.md)。[動きの比較](w2-d.md)は顔・髪の記録値が一致 |
| `outputs/output-runtime.test.ts`、`outputs/browser-runtime.test.ts` | [2D の枠](w1-f.md)、[Browser の復帰](w3-f.md)、[同一受信機の往復](w4-f.md)で動作を確認 |
| `stage/three-d/packaging.test.ts` | [梱包・通信・子管理の再検査](w4-a.md)は 3 ファイル 62 / 62 合格。[再書き出し](w2-b.md)は Unity 50 件と Python 1 件が成功 |

**保存ログの独立確認。** `experiments/player-stage-phase3/` の次のローカル記録を読み取った。各 JSONL を行ごとに `ConvertFrom-Json` で読み、イベント、試行種別または接続番号ごとに集計した。

- `stage/local/w4-input-0VRIT5/events.jsonl` で初回、待機後、再試行が各 5 / 5 成功。途絶は 5 / 5 中断し、校正の valid は維持された。初回の最大受信間隔は 148.7743 ms。中断基準の 150 ms に近く、先行失敗の原因は未確定。
- `stage/local/w4-dual-gRFuVu/events.jsonl` で出力 4 通り、終了 3 回とも終了コード 0・ロックなし、後始末の失敗 0 件。`frame/w4/local/run-LgkfNi/monitor.jsonl` の frame 記録 120 件は同じ名前・1080×1920・DXGI 28。接続番号は 1 → 2 → 3。2 番の最初は透明黒で、再取得と人物表示は別時点。[受信試験](w4-f.md)の人物再表示までの約 4.45 秒、4.54 秒にはこの区別が反映されている。この記録件数から定常 fps は求めていない。

## 差分・留保と再確認方法

比較図の更新前の `architecture.js` では 3D は未接続で `apps/runtime-player-3d/` が候補だった。実体は `apps/player-3d/`。図の更新時は共通の交換処理、3D 中の Browser の透明化、送信者と検査役の違い、Unity プレビューと子の寿命を分けて示す必要がある。これは比較図担当への引継ぎで、製品の追加変更は求めない。

調査は `git status --short`、`rg --files`、`Get-Content -Encoding UTF8`、`rg -n` で上記の関数と参照を追い、`git diff 121fa4cd` と未追跡の新規ソースを併読した。保存ログは W4 の隔離版。後続のヘルパー修正や異常終了時の案内を含む候補版の実機結果とは分ける。今回コードの実行、再ビルド、GPU・OBS 試験は行っていない。
