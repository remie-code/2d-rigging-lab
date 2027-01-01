# W0 A　Playerの入力・身体切替・演技カタログ

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)と[制作・運用](../../../architecture/stage3d-neutral-gaze.md)・[方式C](../../../architecture/stage3d-motion-continuity.md)に基づく設計。以下のパスは原則 `apps/runtime-player/src/main/` 起点。W0 で製品変更・実装試験は行っていない。

## 親プロセスの所有範囲

- 現在は `stage/stage-model.ts` が `threeDTracking` の有無で選択と接続を決め、`../control/selection/character-display.ts` も tracking を要求する。W1 で `role-composition/input-subsystem.ts` の各 composer が入力元別の 3D 接続口を提供する。W2 で `stage/stage-character.ts` の選択・復元と画面を同じ `supports3d` で開く。顔・手・鏡像・較正は tracking のみ。自律側は UDP、手入力、較正を起動しない。
- `stage/runtime-player-stage.ts` の Stage ごとに Control Channel と overlay store を一つ保持する。身体は未選択、2D（`RuntimeExportLoadedPayload` 由来の slots・parameters）、3D（Unity が有効と返した能力・ID）のいずれか。切替中は未選択と同じ空候補にする。親の `stage/stage-channel.ts` はこの状態を広告と要求検証の両方に使う。
- 2D は従来の `models/two-d/mapping/autonomous-frame-heart.ts`、自律3D は親時計で動く専用タイマーを使用する。稼働は同時に最大一つ。3D は各 tick で一度だけ口形、待機、視線を標本化し、2D のモデルパラメータ・Stage Y・拡縮・周期呼吸は渡さない。Unity が瞬き、表情との合成、接触・接地、姿勢の引き継ぎ、揺れを解く。

### 選択・起動・解放

1. `runtime-export-loader/runtime-export-load-workflow.ts` の排他・使用権・保存を維持する。表示済みの身体は次の使用権取得と保存に成功するまで動かす。拒否時は能力も維持する。交換開始時に旧入力を解除して候補を空にし、旧タイマー、演技、待機の再生状態、視線、曲線と前フレームを破棄する。
2. `models/three-d/stage3d-manifest.ts` で選択ごとに実パス・隣接ファイル・bundle SHA-256・登録 packageId を再検査する。motion v1 の7役、v2 の19役と指・袖の既存条件を保持。v2 の拡張は従来19役に Portrait の Startled、WrySmile、MouthFlat の3役がすべて揃う場合のみ。TS は件数と追加組を検査し、B の StageFormat で全役の重複・未知役・実体欠落を拒否する。登録済みモデルの設定は書き換えない。
3. 起動と出力は既存の `stage/three-d/stage-three-d.ts`（[B の通信契約](wave-0-b.md)）を通す。認証済み v1 の configure を維持し、自律は `ready.supportsAutonomousV1` のときだけ `ThreeDRuntime.autonomous.activate` を呼ぶ。Unity は親が指定した資産ルート・承認済み ID とファイル SHA-256 を再検査する。調整用 `stage3d-motions/profiles/<bundle-sha256>.json` は存在時のみファイル SHA-256 を添え、manifest の modelId と照合する。調整なしでも既存機能は保つ。
4. 非同期起動・activate の前後で選択の所有権を確認し、現所有者だけが入力を開始し、能力を公開して選択を記憶する。失敗・非対応は空候補のまま再試行可能にし、別人に切り替えない。中断・終了時は unbind、出力の切離し、子の停止・終了確認、使用権解放の順。旧子からの遅延通知を捨てる。OBS の senderName・frame と身体別の構図を保持する。

## カタログと身体別資産

配布元は `apps/runtime-player/assets/`。使用スロットの `<userData>/` に同じ相対配置で導入し、起動時に一度読む。起動時の自動補完や上書きは行わない。新形式のファイル名と id は一致させる。

| 配置 | 定義と扱い |
|---|---|
| `performances/<performanceId>.json` | 共通の `{version:1,id,description,examples?:string[]}`。説明と例を順に改行結合して既存の `performances[id]` に渡す。例を含む従来の説明はそのまま使う |
| `performance-bindings/2d/<performanceId>.json` | `{version:1,id,targets,clips}`。targets は注視先から clipId への対応、clips は現行の `MotionClip` 辞書。2D 後付け時はこのファイルを加える |
| `performance-bindings/3d/<performanceId>.json` | `{version:1,id,targets}`。既存演技では同じ clipId を使い、3D の実体を参照する。複数の注視先で同じ実体を共有できる |
| `stage3d-motions/{speech,neutral}/<id>.json` | D の 3D 作品。kind は発話が speech、待機が sustained または temporary。待機は description、weight、cooldownMs、when?、multipliers? を持つ。待機 ID は 3D 独自でもよい |
| `speech-motions/*.json`、`neutral-motions/*.json` | 既存 2D をそのまま読む。発話 v1 は id、v2 は `親id--nuanceId` と親子の説明を改行結合した値を共通定義に展開し、targets と clips を 2D に割り当てる。3D 単独配布用にはこの意味だけを抽出できる |

- `controllers/autonomous/control-channel/speech-motion-assets.ts` の ID・説明・既知の注視先（partner/game/viewers）・参照検査を継承する。旧形式から展開した意味と新定義は説明・例が同一のときだけ統合する。意味の競合はその ID、身体別の重複登録は当該身体の競合分を除外して出典を診断する。ファイル順で決めない。
- `(身体, performanceId, attentionTargetId)` で一意に解決する。2D は `speechMotionModelIssue` で口予約・範囲・既定値を検査。3D は [D の形式](wave-0-d.md)に従い track の target から必須能力を導く。省略できるのは `optionalTargets` に指定した実在の `face.*` のみ。未知 target、欠けた必須能力、未検証・欠損の実体を候補に入れない。親の検査と Unity の有効 ID の共通部分だけを採用する。
- `SpeechMotionCatalog` の pairs は解決可能な組だけ、performances はその組が一つ以上ある意味だけを載せる。判定・再生で同じスナップショットを参照する。旧 `speech-motion-archive` は親定義ごとの内容とハッシュを維持する。新形式は意味・身体別参照・実体をまとめて既存方式でハッシュ保存し、`definitionArchive` に該当身体の結果を載せる。過去の履歴は更新しない。

## 自律 Channel と Unity の入力

- v1 `server.hello.payload` に Cockpit の接続内で単調増加する整数 `bodyRevision` を加え、切替開始・完了時に同じ形の `server.capabilities` を全量通知する。この番号は親で検査し、Unity IPC では親の選択所有権と選択ごとの子の `session` で入力を区別する。空候補は `{performances:{},attentionTargets:{},pairs:[]}`。[C](wave-0-c.md) は旧判定・連続抑制・旧視線・遅延 accepted を破棄。親は `intent.motion` 全 op と `intent.gaze` の旧版を拒否する。版を省略する旧クライアントは初回 hello の版のみ有効で、更新後は再接続が必要。発話・待機文脈は独立に扱う。
- `speech-motion-state.ts` の接続 owner・generation・sectionIndex で新しい begin、同文一度の play、end、cancel を管理する。旧文・重複・終了後の play は発火させない。3D は有効な操作を `sendEvent` に FIFO で送り、play に performanceId・attentionTargetId・clipId を載せる。end 後の余韻と次の begin・cancel による割り込みを区別し、同一 tick 内の play→cancel も落とさない。診断用 stageY は 2D 限定。
- `intent.speech` と `intent.speechStream`（open/append/end）は同じ `speech-timeline-state.ts` を使う。2D の口6スロット検査と 3D の口形能力検査を分ける。交換中は `control-channel-overlay-store.ts` の `clearAll` から身体だけの解除を分離し、発話受付、開始時刻、stream cursor、失速時の解放を維持。切替先で現在時刻から続ける。初期未選択では口の要求を拒否し、切断・終了時には発話も解放する。
- Soul 必須の `intent.envelope` を含む既存 kind を広告する。2D の set/envelope は現行通り。3D と交換中は中断用 `intent.set` の mouth-open=0 だけを許可し、stream を止めて口全体を解放する。その他の既知スロット操作は `slotNotWritable`。3D の `sendFrame` は単調増加の frameSeq 付きで最新値だけを送り、mouth は `a+i+u+e+o=open` を閉口中も保つ。
- `intent.neutral` は `NeutralChannelState` の owner・generation と attention/focus/participation を継続。未接続は none/normal/neither。親が姿勢と一時仕草を重み・条件・休止時間で選び frame に載せる。Unity の実再生通知 `autonomousGestureStarted` は現身体・owner・generation・gestureId・選択通番を再照合して `neutral.gesture` に変換する。同じ ID の再選択でも古い通知を採用しない。
- `intent.gaze` は `{op,bodyRevision,generation,seq}` に set 時のみ左上原点の x・y と strength（各 0..1）、ttlMs（整数 1..1000、初期運用 300）を加える。観測世代と世代内連番の逆行・再送を拒否する。clear、受信時からの期限切れ、切断、交換で解放する。演技の注視を優先し、反射はゲームを見る間だけ 2D と 3D に適用する。口・待機の世代とは連動させない。

## 検証と後続担当

W0 では配布 JSON を読み、発話15ファイルを v1/v2 の規則で展開して 44 ID・52 clipId・63組、待機19ファイルを確認した。`speech-motion-distribution.test.ts` と同じく [reviewed.json](../../../experiments/motion-library-astra-63/reviewed.json) の targets を展開し、PowerShell の Compare-Object で performanceId・注視先・clipId の全63組が一致した。以下は後続の試験予定。

| Wave | 担当と再現条件 |
|---|---|
| W1 | A は `speech-motion-assets.test.ts` の隔離プロファイルで片側のみ・両対応・後付け・衝突・欠損・履歴不変、`stage3d-manifest.test.ts` と B の共有 fixture で7/19/22役と拒否例を試す。A の `control-channel/contract/` の JSON・TS・交換例を C のクライアントと照合 |
| W2–3 | A は `input-subsystem.test.ts` の偽時計でタイマー数、割り込み、口形の和、追跡経路の独立を確認。`stage/selection/stage-three-d.integration.test.ts` の自律一律拒否例を対応・非対応に分け、遅延起動・終了競合を再現する。B の模擬子と E の実機・OBS を区別し、C の発話から D の代表6本まで追跡。W3 で本人確認まで停止 |
| W4–8 | 承認後に B・C・D と待機・視線・全組を確認。W6 は A・C が同一接続で発話途中の 2D→3D→2D、旧版拒否、失敗・再起動、OBS 設定維持を検証。W7 は手振りの 3D 限定→2D 追加を再起動だけで確認。W8 は E と配信・Discord、Remie 同時稼働、長時間の復帰を検証 |
