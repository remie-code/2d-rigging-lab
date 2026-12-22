# 視覚の直感と黙る選択　Wave 2 の会話への接続

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [体験の合意](../../../cognition/visual-intuition-live.md) ／ [基盤の契約](wave-1-completion.md) ／ [独立レビュー](../../reviews/visual-intuition-live/wave-2-review.md)

模擬窓と模擬セッションで、白黒画像からの検出、Cockpit サーバ、通常の Fire を通した。起点は tick 43、確定は tick 63。単独で考えている間に「あの攻撃さ」と聞かれ、まだ声に出していなかった自発文を抑えた。次に同じセッションへ後着の発言だけを渡せた。最初の転写から先行の推論が解放されるまでの350 msは試験時計で与えた値。実機で声を出すまでの時間は未測定。

## 保留と通常会話の順番

Gnome C が `apps/soul/agent/src/visual-intuition/visual-experience.mjs`、Gnome A が `src/cockpit/{visual-thinking,cockpit-server}.mjs` と `src/mind/{fire-scheduler,speak-now}.mjs`、それぞれの統合試験を担当した。

- `createVisualExperience` が観測・検出と画像の保持を束ねる。確定した経験を数え続け、見送りや重なりも記録する。保留は一件だけで、最初の確定時だけ `onReady` を通知する。進行中に増えた経験があっても、元の2秒を改めて待たない。
- `peek()` で確かめ、`take()` で一度だけ消費する。通常の応答が決まればそこで合流し、判断中ならその結果を待つ。待機や判定失敗なら単独で考える。単独推論は Decision を通さない。推論に渡した画像は失敗しても同じ保留に戻さない。
- 単独思考中は後着の発言を次の通常判断に残す。手動・従来の呼びかけ・区切り応答は一件待てる。場の変更や KILL 時には待機を解除する。
- 初回レビューで、待機した手動応答が扱った発言を解放後に再判定する競合を発見。手動応答で実際に送信し、発話か意図的な沈黙として完了した分だけを再判定から外した。手動応答の処理中に新しく届いた発言と、失敗・中断時の発言は残す。

## 同じ会話への受け渡し

Gnome B が `src/mind/{fire-orchestrator,visual-intuition-input,vision-input,codex-session,llm-session}.mjs`、`src/voice/speech-streamer.mjs` と関連試験を担当した。

- `fire({intuition, intuitionOnly, canSpeakForIntuition})` は本人の直感に由来すること、起点、後続画像の経過時間と会話を渡す。会話キーのある Codex は新着差分だけを、Claude は従来どおり同じ常駐セッションに直近5分を送る。区画や技の名前は教えない。送信前に画像の世代と寿命を検査し、単独で失効なら `intuition-stale`。通常応答と合流した画像が失効しても同じ場なら画像と教示を外して会話を続ける。
- 単独では呼び出し時点の会話に固定し、後着の発言や通常用の音声・資料・前置きは次の機会に残す。自発OFFでも考える。未発声なら後着の人の発言を優先できるよう、単独時は生成後と再生直前に発話可能か確認する。通常会話に合流する場合は既存の音声入力と文ごとの先行再生を保つ。
- 本人の選択は `intentional-silence`、抑止された本文は `intuition-muted`。抑止した場合は次の同じセッションに未発話だったことを一度伝える。既存の自発OFF時の Decision の稼働条件は維持し、手動の応答を妨げない。自発OFFでも既存の会話リソースの準備が必要で、体ありのロールでは接続URL設定も前提となる。

## Wave 3 に渡すもの

サーバの `options.visualExperienceFactory({onReady,onReset,onEvent,nowImpl})` に指定窓専用の `captureImpl` を使う観測を注入する。`visualExperience.setSource(venueKey,title)` と `stop()` を場の開始・終了、指定窓変更、直感の設定、VC参加・退出と同期し、VC退出時には `visualThinking.cancel()` も呼ぶ。窓の一時失効時は Wave 1 の同一性検査に従う。

`options.onVisualIntuition` と SSE `visualIntuition` に、起点や見送り、確定・統合、失効、思考と応答の経過を通知する。観測の `started / ready / merged / suppressed / unavailable / expired / reset / failed`、会話の `thinking / joined / response-wait / completed / human-wait` を会話行とは別に表示できる。`human-wait` は単独思考中の最初の人の転写から解放までを測る。画像や窓名を観測ログに含めない。

## 確認結果

独立レビュー2巡、差し戻し1回で合格。専用ツリーの `apps/soul/agent` から次の順で338件・347件・129件、計814件が成功した。B の通常回帰は [Wave 1 の再現条件](wave-1-completion.md#再現と未確認事項)で1,279件成功。独立レビューと重複するため合算しない。前回別枠で実行したハードリンク関連20件は再実行していない。

```powershell
node --test src/cockpit/visual-thinking.test.mjs src/cockpit/cockpit-server.test.mjs src/mind/fire-scheduler.test.mjs src/mind/speak-now.test.mjs src/mind/comment-react.test.mjs
node --test src/mind/fire-visual-intuition.test.mjs src/mind/codex-session.test.mjs src/mind/fire-direct-audio.test.mjs src/mind/llm-session.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-silence.test.mjs src/voice/speech-streamer.test.mjs src/mind/fire-orchestrator-recall.test.mjs
node --test "src/eyes/*.test.mjs" "src/visual-intuition/*.test.mjs"
```

模擬入力では抑止された単独思考が続いても、既存の沈黙タイマーは元の予定で作動した。実窓での観測負荷、長時間利用時のテンポ、本人が「あの攻撃さ」から同じ出来事を思い出せるかは未確認。
