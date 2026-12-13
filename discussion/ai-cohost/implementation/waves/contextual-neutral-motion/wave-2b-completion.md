# Wave 2B　場の文脈と Cockpit 表示

[合意](../../../architecture/contextual-neutral-motion.md)・[比較試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)に沿い、配信と Discord の両方で無言の時間から Player に状態を渡す。判定、状態管理、場への接続、表示とブラウザ検証を4名の Gnome が担当した。[独立レビューと再現手順](../../reviews/contextual-neutral-motion/wave-2b-review.md)は第2巡で合格。

## Wave 3 で場を動かす

1. [起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)が [Cockpit サーバー](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)の `neutral` に発話と共通の lazy Channel、身体の有無、判定関数、診断の出力先を渡す。隔離試験では `judge` を差し替える。[場の試験](../../../../../apps/soul/agent/src/cockpit/venue/neutral-venue.test.mjs)が HTTP・SSE と模擬 Player の例。身体ありの開場に必要な既存の接続条件は維持した。
2. 開場時に KILL が解除されていれば、最初の発話より先に「指定なし・通常」と会話参加を送る。自発 OFF でも続く。自分が話していれば話し手、ほかの参加者の発話中は聞き手、それ以外は待機。発声と音声活動の通知、毎秒の確認で更新する。身体なしでは参加だけを追い、接続も判定もしない。
3. [状態管理](../../../../../apps/soul/agent/src/cockpit/venue/neutral-driver.mjs)は注意対象と集中度を10秒ごとに見直す。参加だけの変化、古い行が時間窓から落ちただけの場合、直前と同じ材料では判定しない。判定失敗時は前の状態を保ち、最後の判定成功から30秒経つと注意と集中を「指定なし・通常」に緩める。更新にはその時点の会話参加を使う。状態の判定や応答を音声経路で待たない。
4. KILL・閉場時は購読と判定を止めて同一接続に解除を送り、表示を消す。再開は新しい世代で始め、KILL 中の転写を判定に持ち込まない。切断時は未確認とし、10秒以上間隔を空けて再接続を試みる。接続が替わると最新の状態を送り直し、旧接続や旧世代の遅着、古い受理応答は捨てる。未接続・未対応の間は判定を休む。[状態管理の試験](../../../../../apps/soul/agent/src/cockpit/venue/neutral-driver.test.mjs)。

## 判定に使う文字と負荷

[場の材料](../../../../../apps/soul/agent/src/cockpit/venue/neutral-venue.mjs)は転写への追記と [Channel が受理した発話演技](../../../../../apps/soul/agent/src/channel/cockpit-channel.mjs)から取る。直近60秒の参加者・本人の会話12行、ゲームの確定文字6行、選別済みコメント6行、発話演技3件まで。判定入力は各500文字以内。発話用の未読位置は進めず、画像・音声や内部の話者 ID は送らない。

[文脈判定](../../../../../apps/soul/agent/src/mind/neutral-judge.mjs)は共通の Decisions 通信を使い、1回の要求で注意対象と集中度の2問を尋ねる。固定の説明をキャッシュ用の先頭に置き、変化する材料と現在状態は後から渡す。3秒の期限があり、片方でも不正な回答なら更新しない。[模擬通信の試験](../../../../../apps/soul/agent/src/mind/neutral-judge.test.mjs)では固定部、入力、期限、中断を確認した。既存の会話指示・発話判断・発話演技の判定には身体用の指示を足していない。

## 今の状態と実際の仕草の読み方

[ヘッダー](../../../../../apps/soul/agent/src/cockpit/ui/header.mjs)は耳の「聞いてる」と並べて、`state.neutral` の注意対象・集中度・会話参加・送達を表示する。[表示文言](../../../../../apps/soul/agent/src/cockpit/view-logic/neutral.mjs)の「受理済み」は状態要求への受理応答があるときに限る。実際に何が始まったかは「仕草開始」の ID とそのときの三軸で読む。SSE の `diagnostic` とターミナルの `[cockpit] neutral` に、本文なしで状態・判定・送達・仕草開始・解除を区別して記録する。ブラウザ側の変更は `ui/app.mjs`、`header.mjs`、`styles.mjs`、`feed.mjs`、`rows.mjs`、`view-logic/neutral.mjs` と [表示試験](../../../../../apps/soul/agent/src/cockpit/cockpit-ui-neutral.test.mjs)・[ブラウザ試験](../../../../../apps/soul/agent/src/cockpit/neutral.browser.mjs)。

## 隔離試験

実装担当は判定まわり70件、状態管理と Channel・判定28件、場の配線と既存の周辺試験122件、画面351件を確認した。試験群には重複がある。任意の JavaScript 型検査では依存先の `channel-client.mjs` など既存の型注釈に診断があり、依存全体での合格は確認していない。追加行に該当する診断はなかった。

第1巡の追加確認で Discord 切断時に長い表示名や KILL 通信失敗が重なると警告・操作ボタンが隠れた。幅1800px以下では名前とモデルを縦に並べ、長い名前はホバーで全文を読めるようにした。通信失敗の表示を警告の下へ移し、VC 切断表示の幅を確保した。第2巡で幅1200〜1920pxの12種類・表示名の長短・KILL 通信失敗の有無の48条件と、配信・Discord 各2解像度で再確認した。[配信](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/stream-1200-accepted.png)・[Discord の切断と通信失敗](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1501-long-error.png)・[ログ](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1920-log.png)・[座標](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1200.json)。

実 API による判定品質・キャッシュ命中率の計測、実配信・実 VC は行っていない。実 Player との通し試験は Wave 3A、連続映像の評価は Wave 3B が扱う。この担当の検証資料はブラウザの静止画と座標記録。
