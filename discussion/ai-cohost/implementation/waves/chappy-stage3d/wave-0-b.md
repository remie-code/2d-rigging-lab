# W0 B　Unityの自律入力、モデルと演技の互換性

2027-01-01。[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)の設計記録。B は `apps/player-3d`、`packages/stage3d-*`、`apps/runtime-player/src/main/stage/three-d` を担当する。登録時の TS manifest 検査・選択・入力の生成は A、演技資産の制作は D。W0 の変更はこの記録のみ。

## 現状と W0 の確認

- `06812453` の [StageFormat](../../../../../packages/stage3d-format/Runtime/StageFormat.cs)、[登録検査](../../../../../apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts)、[Exporter](../../../../../packages/stage3d-exporter/README.md) を照合した。TS は構成・件数と bundle の SHA-256 を検査し、Unity は厳密な JSON 検査と実体の Bind を行う。登録名 33 Lite の実体と制作側の差（35-lite、19役と22役）は[移行試験](../../../experiments/stage3d-motion-continuity.md)の記録による。
- `git show b11eb3da` と現行ソースを比較。PowerShell で合成 fixture の版1・85骨・7形状、現行の指・袖と追加表情ブランチの差、[試作](../../../../../experiments/chappy-stage3d-motion/Turn.cs)だけが要求する下腿・足首、StageOutput の2ファイル制約、IPC 両端の64 KiB制限を読み取り検査し、6項目一致。試作の `core.cs` は Transform 名で骨を探す。現行の必須脚は左右の UpperLeg までで、Animator から追加骨が取れる保証はない。
- 現行 StageHost は初回描画後に ready を返し、StageMotion は顔の校正後に身体・顔と揺れを進め、手を別途反映する。自律入力は未実装。以下は W1 以降の決定であり、今回はビルド・Unity 起動・実モデル照合・再生試験を行っていない。

## W1　形式と移行

1. `schemaVersion: 1` を維持。motion.version 1 は従来の7形状と hair/tie、版2 は19形状と swings。版2 に限り Portrait の Startled・WrySmile・MouthFlat を3役一組で追加できる。TS で版別の件数と追加組を確認し、StageFormat で不足・重複・未知役・renderer 違い・実形状欠落を拒否する。motion 自体のない旧出力は従来どおり Exporter の ParseExisting 専用。
2. `b11eb3da` から任意3役の検査、ExpressionResponse / ExpressionDriver の合成と試験を現行コードへ移植する。指・袖・手入力を含む現在の処理を維持し、ブランチの単独 `setExpression` 通信は導入しない。自律演技の曲線を Unity で評価し、追跡から驚きや苦笑を推定しない。
3. 両版の `fingers` は省略または左右5指×3節の全30役、`sleeves` は独立に省略または4役。Exporter の `StageFingerPaths.FromRig` / `SleevesFromRig` で複製側を対応付け、保存後も親子・一意な相対パス・スキニングを検査する。指がなければ手首まで。追加表情・指・袖は登録名や見た目から補完しない。
4. 新 Player と Unity を揃え、制作側で検証した manifest と bundle を別ディレクトリに一組で用意する。対象を停止して同じ ID の参照先を変更し、初回描画・能力・表情・指を確認する。旧版へ戻す前に元の組へ参照を戻す。現登録の設定だけを上書きしない。

**35-lite の考え込みを W3 で再生する手順**　指指定のない現登録から直接再生する前提を置かない。新 Format で制作側の22役の組を検査し、ID と bundle が対象に一致することを確かめる。指・袖が未定義で、指の骨名が一意かつウェイトがある場合は [Exporter の手順](../../../../../packages/stage3d-exporter/README.md)で全30役を実際の骨名に対応付け、`Tools~/add-bindings.ps1` を別の新規出力先に実行する。`test-add-bindings.ps1` で再現性と元の組の不変性を確認する。この工具では表情や骨自体は増えない。適用条件を満たさなければ制作元で必要な骨・ウェイトを整え、22役と指を指定して StageExporter.Export から別途出力する。下記の脚と顎を調整し、切替後に Unity が指・接地・顎の接触と対象 clipId を返すことを確認する。

## モデル別の調整と演技資産

モデルの2ファイルは維持する。実配置の `<userData>/stage3d-motions/profiles/<bundle-sha256>.json` にモデルごとに一度、次の調整を保存する。モデル更新時は新しい実体で再計測し、同じ演技を使う。

| 欄 | 版1の意味 |
|---|---|
| `version, modelId, sha256, heightM` | 版1、manifest の ID と bundle ハッシュに一致。身長は制作時の足裏から頭頂までの正の有限値（m）。髪や現在姿勢で変えない |
| `rest` | 書き出し時の脱力姿勢に対する役別の局所回転補正（単位四元数 xyzw）。未指定役は恒等。適用後を自律再生の基準とする |
| `legs`（任意） | `{role,path}` で LowerLeg.L/R と Foot.L/R の4本。ルート相対で一意、同側 UpperLeg → LowerLeg → Foot の親子と有限な正の節長を Bind 時に照合。基準足首の位置・向きを接地目標にする |
| `contacts.chinRight`（任意） | Head 局所の顎側目標、Hand.R 局所の接触点（距離は m）、Head に対する手首の回転 xyzw、モデル基準の肘の曲げ方向。指を含めた姿勢で調整する |

[D の演技定義](wave-0-d.md)を正とし、`speech/<clipId>.json` と `neutral/<id>.json` を Unity が起動ごとに読む。親が承認した ID とハッシュを照合し、時刻・次元・値域・役の検査後、target から必要能力を求める。

- `rotation.<role>` は基準姿勢へのモデル正面座標での回転差、`finger.<role>` は親に追従する局所回転差。xyzw を Slerp する。`position.Hips` は身長比の xyz に対象の heightM を掛け、両足の接地を必須とする。`contact.chinRight` には指と顎の調整が必要。
- `face.<role>` は対象形状を要求し、Startled は MouthFlat も使う。`gaze.xy` は GazeRight・GazeUp を正とする ±1 で4方向の形状を要求し、`gaze.weight` は 0〜1。D が `optionalTargets` に列挙した顔役だけ省略できる。必須能力が欠ける演技は候補から外す。調整なし・不一致・不正なら調整を使わず理由を返し、基本の待機・発話と既存の追跡を保つ。

## W2 以降　親と Unity の入力契約

認証済み IPC v1 の `session, seq, replyTo`、configure と出力所有権を維持する。`ready.supportsAutonomousV1 === true` のときだけ ThreeDRuntime.autonomous を公開する。未対応の子は従来の追跡用途で使える。[親](wave-0-a.md)が接続ごとの bodyRevision を検査し、Unity 側では選択ごとの子セッションを境界とする。

| 操作 | 順序と寿命 |
|---|---|
| `activate` | 親が信頼済み実配置ルート、種別別の ID・ファイル SHA-256、調整がある場合はそのファイルの SHA-256 を渡す。Unity はルート内の通常ファイルを検証し、実際に使える表情・指・袖・接地・接触と種別別の再生可能 ID を応答する。1行64 KiB（LF 除外）に収まるよう一覧は必要時に分割し、完了時だけ公開。自律と顔・手の追跡は排他。stage-three-d.ts は非同期 bind の前後で現在の所有者を照合し、失効した結果を破棄する |
| `sendEvent` | `owner, generation, sectionIndex` と `op` を順序保証で送り、play に限り `performanceId, attentionTargetId, clipId` を添える。begin は新しい組だけ受理し前の動きを解放。同じ組の play は一度。end は後続 play を閉じ、演技の余韻を許す。cancel は end 後も残る動きを解放する。古い組・重複を再生せず、次の描画前に届いた cancel も反映する |
| `sendFrame` | 親の相対時計で標本化した `mouth, neutral, gaze` の全状態を単調増加する frameSeq 付きで送る。応答待ち1件と未送信の最新1件だけ保持。口・待機・視線の寿命は文と独立。親は失効した未送信値を破棄し、切断・解除時は該当状態を直ちにゼロまたは null に更新する |

- `mouth` は `a,i,u,e,o,open` 各 0〜1、母音の和が open。親が既存の音声時間割と終端を評価し、Unity は母音を Mouth と対応する Ink に等量で出す。開度を二重に掛けない。待機の瞬きと演技の閉眼、口角を合成し、驚きと苦笑の和を最大1に正規化して `(1-Blink)(1-EyeSmile)` で弱める。MouthFlat は閉眼補正前の驚き × `(1-open)(1-MouthSmile)`。試作口パクは使わない。
- `neutral` は親が現在の文脈から選んだ持続姿勢・一時仕草の ID と所有者・場の世代・選択通番。Unity は同じ選択を再始動せず、開始した仕草だけ `autonomousGestureStarted` で owner・generation・選択通番・gestureId を返す。親が再照合し `neutral.gesture` に変換。解除時は単独待機。周期的な呼吸を加えない。
- `gaze` は親が期限と世代を確認した `{x,y,strength}`（左上原点、各 0〜1）または null。画面注視時だけ、画面右をモデル左、画面上を正に変換し、瞳から顔へ遅れて反映する。演技の明示注視を優先し、期限切れの反射を復活させない。映画館版の顔の補正は画面を見る姿勢に限る。
- 旧 bodyRevision は適用しない。入力停止時は古い口や視線を保持し続けず、通信断・停止・身体切替では親が送信とタイマーを止め、Unity が接触・表情・再生状態を解放する。出力解除と子の終了確認は従来経路を使う。再起動時は再認証と activate を経て有効な状態だけを受け直す。

## W3 の解法と以後の試験

[方式C](../../../architecture/stage3d-motion-continuity.md)に従い、割り込み時の実姿勢と次の入口との差を、顔・首・胸・腰・腕・指ごとに D の指定時間で減衰する。腰と上体の後に両脚の IK を解き、顎の接触重みと保持時間に応じて頭に対する手首を追従させる。肩と肘に動きを分け、解放時は肘・手首を局所回転で戻す。途中の再割り込みでもその時点の接触度・姿勢を取り直す。最後に既存の揺れを連続して進め、遷移の組別分岐を作らない。

- W1 は Format の `Tests~/test.ps1` と TS manifest 試験で7・19・22役、追加の一部だけ、重複・誤った形状、指と袖の有無、調整不一致・脚の誤接続を検査。実モデルの Bind と旧モデルの初回描画を別に確認する。
- W2 は transport / host の CPU 試験、three-d-runtime の模擬子で未対応・競合・遅着・同フレーム取消・切断を確認。実機は発話と閉眼、口角、追加表情、追跡なしの揺れと OBS を確認する。Remie の顔・手・袖も回帰対象。
- W3 は代表6本を製品と同じ再生器で撮影。考え込み→E3 は旧試作と同じ30 fps・3.6秒切替に加え、手の上昇中・解放中・第三の割り込みを同期比較する。足首ずれ、手首目標との差、指先と頬や靴底の見え方を配信画角・側面・全身で区別する。旧試作の測定値は参考。本人承認まで全数移植を止める。別体格での再現性は W7 の確認項目。
