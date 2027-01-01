# チャッピーの発話演技52本の対応

## 製品の共通定義と3Dの参照（W5）

[共通定義](../../../apps/runtime-player/assets/performances/) と [3Dの参照](../../../apps/runtime-player/assets/performance-bindings/3d/) は同じ `<performanceId>.json` を使う。注視先をキーにして `targets` から [3D演技](../../../apps/runtime-player/assets/stage3d-motions/speech/) の `<clipId>.json` を引く。例えば `shared-laughter` の相方は19、ゲームと視聴者は20。2Dの旧形式はそのまま読み込む。共通定義の説明文は2Dの文面と例を維持し、旧形式のversion 2では親の説明と個別の説明を改行1個で結ぶ。

リポジトリ直下で `node experiments/chappy-stage3d-motion/catalog/product.mjs` を実行すると、下記W0の照合に続いて共通定義44件と3Dの参照44件を比較し、全63組が参照する52本のID・種別・版・尺を確認する。引数なしでは読み取りだけを行う。

定義を再生成するときは同じコマンドに `--create-missing` を付ける。旧2Dの説明と [takes.json](takes.json) の対応から、配布元に不足している共通定義と3Dの参照ファイルだけを作る。既存ファイルの内容が一致しないときは書き込み前に停止する。動作曲線の生成は [W3の6本](../product/author/) と [W5の46本](../product/library-author/) を参照。演技の配置後に引数なしで再検査する。利用中のプロファイルへの登録や更新は行わない。

## 旧3D発話試作と2D配布版の対応（W0）

[takes.json](takes.json) は旧比較の番号 `id` 順に1クリップ1行。2Dの [採用一覧](../../../discussion/ai-cohost/experiments/motion-library-astra-63/reviewed.json) と、旧3D発話試作が参照した `tmp/speech-motion/astra-63-library/catalog.json` の番号・見出し・`key`（`clipId`）・`targets` を全件照合した。元の `asset` は [2D配布ファイル](../../../apps/runtime-player/assets/speech-motions/) の拡張子を除いた名前。試作の台詞とタイミングは [timing.json](../suite/timing.json) の同じ番号を引く。

- `performanceId` と `targets` 中の注視先1個から `clipId` が決まる。44演技、52クリップ、63組。例えば19は相方、20はゲームと視聴者が共有する笑い。旧3Dは1番号につき視線を含む固定演技1本で、共有行の2対象を別々に撮影した記録はない。
- `source` はこの実験のルートから見た演技の定義、`method` はUnity Editorの撮影入口、`input` は撮影作業先で読み込むファイル。`frames` は旧3D入力の行数（40 fps、撮影前の馴染ませ区間を除く）。2Dの `durationMs` とは別の尺である。

| 番号 | 身体・表情の定義 | 入力 |
|---|---|---|
| 01〜12、13〜18、19〜33、34〜46・51〜52 | 順に [questions](../suite/questions.py)、[search](../suite/search.py)、[joy](../suite/joy.py)、[react](../suite/react.py) の `take(id, …)` から `done()` まで。[LibraryFilm.cs](../LibraryFilm.cs) の `LibraryShots` → `LibraryPose` | [act.py](../suite/act.py) で生成する `suite/NN/score.txt`。29列＋母音5列 |
| 47・48・50 | [WryTrio.cs](../WryTrio.cs) の `WryShots` → `WryPose(t,k)`。順に `k==47`、`k==48`、残る `else`。表情キューも各番号別 | `takeNN/lips.txt` の母音5列 |
| 49 | [Deflated.cs](../Deflated.cs) の `Roll49` → `DeflatePose(t,i)`。第2引数はフレーム番号 | `take49/lips.txt` の母音5列 |

リポジトリ直下で `node experiments/chappy-stage3d-motion/catalog/verify.mjs` を実行する。Node標準機能のみで、全組の配布先、採用済み2DクリップのSHA-256、番号・尺、Pythonの定義、撮影キュー、C#の入口と入力参照、個別4本の母音列を確認する。

保全時に計11,148フレーム分の旧入力52本を [expected.json](../expected.json) と照合し、改行をLFに統一したSHA-256がすべて一致した。共通48本のフレーム値の再検証は別途、試作のスコア再生成時に行う。Unityでの見た目や実際の発話との同期はこの照合の対象外。

## W3の比較元

[移行試作](../../../discussion/ai-cohost/experiments/stage3d-motion-continuity.md) と [発話試作](../../../discussion/ai-cohost/experiments/stage3d-neutral-gaze.md) は別の収録。[W3で確認した6本](../../../discussion/ai-cohost/implementation/waves/chappy-stage3d/wave-3-d.md) は右列の発話番号のIDとW3独自の尺を維持する。W5で追加した46本は旧発話入力の `frames × 25` ミリ秒。

| W3の演技 | 旧比較の基準 | 採用した発話番号 |
|---|---|---|
| 振り向き | [Turn.cs](../Turn.cs) のB `Pose(t,true)`、移行では `Partner` | 10 相方の話に引き込まれる |
| 考え込み | [Five.cs](../Five.cs) のD `Gesture(t,3)`、`Think` | 45 意味を考え込む |
| E3の笑い | [Laugh.cs](../Laugh.cs) の `LaughBreath`、`Amused` | 19 相方につられて笑う。20はW5で `joy.py` から移植 |
| 驚き | FiveのC `Gesture(t,2)`、`Startle`。移行02・04の追加表情も含む | 34 不意を突かれて身を引く |
| 苦笑 | 移行試作に苦笑は含まれない。発話試作の `WryPose(t,47)` を参照 | 47 やれやれと首を振る |
| 前傾 | FiveのB `Gesture(t,1)`、`Lean`。待機中の映画館版は別試作 | 11 気になる物をのぞき込む |

考え込みからE3へは [Links.cs](../Links.cs) の `Act34.Links` で、共通処理の `links/1` と [Bridge.cs](../Bridge.cs) の `Carry` を使う個別調整の `links/7` を比較する。両方とも収録開始から108フレーム（30 fpsで3.6秒）で引き継ぐ。移行05の首かしげ `Tilt` は旧6通りの一部であり、W3の苦笑と区別する。
