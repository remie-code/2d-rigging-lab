# W0 D　制作原本と3D演技データ

[計画](../../orchestration/chappy-stage3d-wave-plan.md)のW0。対象は[方式C](../../../architecture/stage3d-motion-continuity.md)の演技と移行、[映画館版](../../../architecture/stage3d-neutral-gaze.md)を含む待機と視線。制作原本・入力の復元と、現行2Dから試作を引くID照合は独立して検証できるため、Gnomeを分けた。

## 保存先と照合

- [比較を再現する手順](../../../../../experiments/chappy-stage3d-motion/README.md)と[発話52本の対応表](../../../../../experiments/chappy-stage3d-motion/catalog/README.md)を入口とする。2Dの採用一覧から番号を引き、旧3Dの定義、撮影メソッド、時刻と入力に辿れる。
- `node experiments/chappy-stage3d-motion/catalog/verify.mjs` が成功。44 performanceId、52 clipId、63組が配布版の参照と一致し、2Dのクリップは採用時のSHA-256と一致した。共通48本と苦笑4本を合わせた旧発話入力は40 fpsで11,148フレーム。複数注視先に対応する行も、旧3Dの撮影はクリップごとに固定の1本。
- `python -X utf8 experiments/chappy-stage3d-motion/prepare_inputs.py` で新規作業先に再生成し、旧58ファイルのSHA-256が一致した。発話52本、3作品各25秒の16×9数値から選んだ視線（11・19・9件）と各750フレーム、2D待機比較入力、発話比較ページを含む。
- 別途、既存の05・12・49の静止画から各4画角を一時出力し、ffprobeで12本のフレーム数・40 fps・音声尺を確認した。ほかの合成スクリプト6本は仮素材で26出力を確認した。旧GazeFilm最終稿は1作品の撮り直し用だったため、残る2作品の初回画角をLevelFilmから正面と推定して復元した。
- 私的モデル・録画・比較動画・中間画像は同梱しない。Unityでの再撮影、残る全尺の合成、旧モデル比較、2D待機描画、ブラウザ表示、実音声駆動、製品での再生と見た目、別体格での接触は未検証。
- W3は移行試作の振り向きB、考え込みD、笑いE3、驚きC、前傾Bと、発話試作の苦笑から1本を比較する。発話19・20とE3の演出は異なる。旧試作の考え込み→E3は30 fpsの108フレームで引き継ぐ。共通版と個別調整版を同時刻で参照し、手の上昇中・解放中・第三の割り込みも追加する。配信画角・側面・全身で本人が確認するまで全数移植に進まない。

## 製品用ファイルの契約

W1以降の実装基準。試作を撮るEditorコードと製品が読むファイルを分ける。製品側には組ごとの遷移コードも演技ごとのC#も追加しない。既存の制御範囲なら、次回起動時にデータを読み直す。

- 同梱元は `apps/runtime-player/assets/stage3d-motions/`、実配置は `<userData>/stage3d-motions/`。親が信頼済みルートと承認済み参照を渡し、Unityがモデルと照合した結果を親に返す。選択対象は[Aのカタログ](wave-0-a.md)と検証結果の積集合。発話時はIDで引き、曲線一式は送信しない。
- `speech/<id>.json` の `id` は3DのclipId。移植分は対応する既存clipIdを使う。意味、感情例、performanceIdと注視先からの参照は共通定義と身体別のbindingsに置く。同じclipIdを複数の注視先で使える。旧2Dのファイルや履歴は維持する。
- `neutral/<id>.json` は3Dで独立した待機ID。持続姿勢を `sustained`、単発の仕草を `temporary` とし、トップレベルの `description, weight, cooldownMs, when?, multipliers?` は現行2Dの選出条件に従う。映画館版の補正は画面を見る姿勢にのみ含める。待機には呼吸を模した周期運動を加えない。
- モデル一式と校正は[Bの契約](wave-0-b.md)に従う。`profiles/<bundle-sha256>.json` のmodelIdとハッシュを照合し、基準姿勢、身長、脚、接触点を一度調整する。これらを各演技に複製しない。

### 時間と値

UTF-8 JSONの1オブジェクトに `version: 1`、`id`、`kind`（speech / sustained / temporary）、`durationMs`、`entry`、`tracks`、任意の `optionalTargets` を持たせる。ディレクトリ、ファイル名、id、kindは一致させる。

各トラックは `{"target":"face.Blink","keys":[{"timeMs":0,"value":[0]},{"timeMs":80,"value":[1]},{"timeMs":190,"value":[0]}]}` の形。時刻はクリップ先頭からのミリ秒で、小数可。全数値を有限とし、正の尺の範囲内でキーを厳密な昇順に並べる。端の外は端値、スカラーとベクトルは線形補間、単位四元数は短い側の球面補間。緩急は制作時にキーとして残す。固定フレーム数に依存しない。

| target | valueと必要な能力 |
|---|---|
| `rotation.<role>` | Hips、Spine、Chest、Neck、Head、左右のShoulder / UpperArm / LowerArm / Hand（末尾 .L / .R）。モデル正面を基準にしたUnityルート座標で、校正後の基準回転に左から掛ける差分 [x,y,z,w]。親から順に評価する |
| `finger.<role>` | StageFormat.FingerRoles の例は Index3.R。親に対する基準局所回転への左積の差分 [x,y,z,w]。親の動きに追従させる |
| `position.Hips` | ルート座標での基準位置からの差 [x,y,z] を制作者側のheightMで割った値。身長は足裏から頭頂までの長さで髪や飾りを除く。再生モデルのheightMを掛けて戻す。両脚の接地を要求 |
| `contact.chinRight` | [0〜1] の拘束重み。右手指と、Head・Hand.Rの局所接触点、相対向き、肘ガイドを含む校正が必要。手を上げる途中も重みを持つ |
| `face.<role>` | Blink / EyeSmile / Wink.L / Wink.R / MouthSmile / Startled / WrySmile の各 [0〜1]。StartledにはMouthFlatも必要。口の平たさは開度・口角と合成して導出する。母音、Ink、試作台詞の口パクを焼き込まない |
| `gaze.xy`、`gaze.weight` | [x,y] は各 −1〜1、正がGazeRight・GazeUp。4方向の役を使う。重み [0〜1] で文脈や画面反射に対する演技の注視優先度を指定。1で演技に固定、0で外部の注視に戻る |

指定のない部位は基準に従い、指は親に追従する。持続姿勢は終端を保ち、temporaryはその姿勢への差分を重ねる。仕草は両端を差分ゼロにし、終端で下の姿勢が残るようにする。発話は演技の尺で進め、音声の長短に合わせて一律に伸縮しない。発話から待機へも現在姿勢を経由する。

未知の版・target、重複target、空のトラックやキー列、範囲・次元違いはその資産を除外する。必要能力はtargetから導出し、モデルに不足があれば候補から外す。演出上省略できる顔のトラックだけ、実在する `face.*` のtarget名を `optionalTargets` に列挙できる。未対応ならそのトラックだけを省く。未知の役を指定できる仕組みにはしない。旧19役モデルに追加3役を暗黙に要求しない。

### 姿勢を引き継ぐ時点

`entry` は遷移先が持つ。単独での比較は0から、割り込みは `cueMs`（0以上、尺未満）から再生する。`hipsMs, trunkMs, neckMs, headMs, faceMs, fingersMs` は腰、胴と腕、首、頭、表情と視線、指の差を戻す正の時間。`holdMs` は右手の接触を保つ非負の時間、`releaseMs` は解放にかける正の時間。いずれも映像のfpsから独立したミリ秒。

次の姿勢をサンプルする前に現在の合成結果と接触重みを取得する。差を部位別に減衰し、腰と上体の合成後に両足を接地する。右手が接触中なら頭との関係を保って肩・手首・肘を補正し、解放は肘・手首の局所回転と指を引き継ぐ。途中の割り込みでもその時点の結果を使う。目と口の実時刻の入力、揺れはUnityの共通処理で合成する。試作の保持時間や画面反応のしきい値は全演技共通の定数にしない。
