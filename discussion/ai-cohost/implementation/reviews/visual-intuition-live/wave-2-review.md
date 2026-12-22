# 視覚の直感を思考につなぐ　Wave 2 独立レビュー

[計画](../../orchestration/visual-intuition-live-wave-plan.md) ／ [実配信での合意](../../../cognition/visual-intuition-live.md) ／ [保留と画像](../../../cognition/visual-intuition-experience.md) ／ [Wave 1 の確認](wave-1-review.md)

専用ツリーの `apps/soul/agent` で Node.js v24.19.0 を使用。実窓の撮影や負荷、本人の体験は後続の確認事項。

## C　観測から経験への接続　初回合格

[接続](../../../../../apps/soul/agent/src/visual-intuition/visual-experience.mjs)と[試験](../../../../../apps/soul/agent/src/visual-intuition/visual-experience.test.mjs)を[画像の保持](../../../../../apps/soul/agent/src/eyes/visual-observation.mjs)・[経験の確定](../../../../../apps/soul/agent/src/visual-intuition/visual-intuition.mjs)に照らして確認した。

```powershell
node --test "src/eyes/*.test.mjs" "src/visual-intuition/*.test.mjs"
```

129件すべて成功。既存の観測系103件・経験形成16件に、今回の接続10件を含む。共有カメラの試験では撮影部分を模擬し、リサイズで消費済み画像が即座に失効し、同名の別窓への交代で慣れが消えることを確認した。

- 同じ時刻に前の経験の確定と次の経験の開始が重なると、確定を先に処理する。保留中も次の経験や見送りを数え、後続の採用分を一件にまとめる。保留の起点・最初の確定時刻は維持し、中間の画像には後から採用した起点を使う。起点JPEGがない場合は他の画像で補わない。
- `take()` は一度だけ消費し、後続の保留が生じても取得済みの画像を即座には無効にしない。消費後も `isCurrent()` が撮影世代と起点90秒・最新10秒の期限を確認する。期限だけで失効したときは保留を取り消し、判定中の経験を残す。送信直前に実際に検査する経路はBの確認対象。

追加の模擬時計試験は上の件数に含めない。100ms刻みで320×180の白黒画像を使い、各時刻をJPEGの識別子とした。初期値0から、tick 43・63・83・923で最上段の20×20画素を左端から順に40画素ずつずらして輝度120へ変え、そのまま維持した。103の時点で経験3件、通知1回、保留画像は43・83・103。942では有効で、943で旧保留の失効と923の確定がこの順に起こり、新しい一件だけを取得できた。取得した画像は1042で有効、1043で無効だった。

別の試験ではtick 43で左上の一区画だけを変え、63で消費。撮影世代の失効直後に取得済み画像が無効となることを確認した。64で最小化し、同じ識別子の窓で最初の入力を再生した。確定時刻の差を60・75・90分としたとき、実効回数は順に2・1.5・1で、60分のときだけ見送った。

## A　思考の排他・通常応答との合流　初回差し戻し

[思考と保留](../../../../../apps/soul/agent/src/cockpit/visual-thinking.mjs)・[Cockpitの接続](../../../../../apps/soul/agent/src/cockpit/cockpit-server.mjs)・[発火予定](../../../../../apps/soul/agent/src/mind/fire-scheduler.mjs)と[統合試験](../../../../../apps/soul/agent/src/cockpit/visual-thinking.test.mjs)を確認した。

```powershell
node --test src/cockpit/visual-thinking.test.mjs src/cockpit/cockpit-server.test.mjs src/mind/fire-scheduler.test.mjs src/mind/speak-now.test.mjs src/mind/comment-react.test.mjs
```

初回の最終版で333件すべて成功。統合試験10件を含む。直感だけで考えるときはDecisionを経由せず、通常の判定が先に進行している場合は結果を待ち、応答する場合だけ同じ推論に画像を合流する。判定の見送り・失敗後は保留を解放し、直感の推論自体に失敗しても再試行しない。思考・発話をまたいで8秒保留した場合も次の機会は一件で、再度2秒待たない。推論中に自発発話をOFFからONへ戻しても、その推論は無発声を維持し、次の推論から発声できる。

模擬撮影から実際の経験形成・Cockpit・Fireを通す試験では、tick 43の起点を63で渡し、後着の「あの攻撃さ」で未発声の本文を抑えた。同じ模擬セッションへの次の問い合わせには後着の発言だけが入った。待ち時間350msは模擬時計で転写が届いてから先行Fireが解放されるまでの値。追加で統合試験の模擬サーバーに対し、手動要求が `response-wait` になってから `POST /api/kill` で停止した。待機中の手動要求は `inactive`、先行直感は発声不可、追加のFireは0件。

**初回の指摘**　手動応答に渡した発言を再判定し、本人が黙った直後に同じ内容で再び応答を求め得る。統合試験の `fixture` を自発ON・speak-nowで使い、実際の `createFireOrchestrator` に同じ会話キーの模擬セッションを渡した。次の手順で再現した。

1. `ready(10)` で単独推論を開始し、最初の問い合わせを保留する。「あの攻撃さ」を転写してから `POST /api/fire` を送り、`response-wait` まで待つ。
2. 最初の推論を `<silent>` で解放する。待機していた手動応答は「you: あの攻撃さ」を受け取り、これも `<silent>` を返す。新しい発言は追加しない。
3. 手動応答後に同じ発言の `after-busy` 判定が走る。判定で `respond` を返すと、3回目の問い合わせに「（前回から新しい発言はなし）」が届いた。

先行直感の終了時に `settled()` が待機手動応答を開始し、転写の積み残しはその終了後の `notifyIdle()` まで残っていた。手動応答が実際に処理した分だけ再判定から除き、後着分や未処理分は残すよう修正を依頼した。

### Aの再確認　2巡目に合格

[通常会話の判定](../../../../../apps/soul/agent/src/mind/speak-now.mjs)で忙しい間の転写番号を保持するように変更した。待機した手動応答が発声に成功するか本人が沈黙を選び、同じ判定器・発火番号の送信記録が得られた場合だけ、その応答に渡した転写番号を除く。

上記Aのコマンドを再実行し、5件を追加した338件すべて成功。発声成功・本人の沈黙では2回の問い合わせで終わり、手動推論中の新着があれば次回には新着だけを渡す。手動推論の失敗・SDKの中断なら元の発言を次の問い合わせに渡せた。

初回指摘と同じ追加試験でも、判定0回、問い合わせ2回で終了した。さらに手動要求が待機している間に `ready(40)` と「追加の話」を入力し、模擬セッションが画像の送信を `visionInput.onDispatch(true)` で通知する条件でも再試験した。2件の転写と後続の画像が手動応答に合流し、同じ発言の再判定は0回だった。

## B　同じ会話での思考と発声　初回合格

[Fire](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)・[直感の教示と発声可否](../../../../../apps/soul/agent/src/mind/visual-intuition-input.mjs)・[送信前の検査](../../../../../apps/soul/agent/src/mind/vision-input.mjs)・[Codex](../../../../../apps/soul/agent/src/mind/codex-session.mjs)・[Claude](../../../../../apps/soul/agent/src/mind/llm-session.mjs)・[再生](../../../../../apps/soul/agent/src/voice/speech-streamer.mjs)と[直感の試験](../../../../../apps/soul/agent/src/mind/fire-visual-intuition.test.mjs)を確認した。

```powershell
node --test src/mind/fire-visual-intuition.test.mjs src/mind/codex-session.test.mjs src/mind/fire-direct-audio.test.mjs src/mind/llm-session.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-silence.test.mjs src/voice/speech-streamer.test.mjs src/mind/fire-orchestrator-recall.test.mjs
```

347件すべて成功。

- 単独推論では開始時に会話の範囲を固定し、起点・途中・最新の順に画像と経過時間を伝える。通常用の直接音声、資料、前置きを消費しない。通常応答と合流するときには会話を優先し、画像や音声とともに通常の一回分の指示を使える。自発発話OFFでも通常応答は話せる。
- 送信直前の画像失効では単独推論を取り消し、合流時には通常の会話と指示を残す。同じ場かどうかも確認する。推論失敗や中断は意図的な沈黙と区別する。失敗前の直感の断片は発声せず、その場で再試行しない。
- 単独の直感では生成完了後と再生開始前に発声可否を確認する。通常応答に合流したときは最初の一文から先に再生できた。自発発話OFFで本文と依頼が返っても、音声合成・再生・発話モーション・依頼・架空の発話行は生じなかった。合成中・器の受理待ち中の取り消しでも再生しない。
- 同じ会話キーを持つCodexでは新着だけを送る。Claudeは既存の会話キーを持たない経路を使うため、同じ常駐セッションに直近5分の範囲を毎回送る。模擬Claudeに「先の話」を渡して自発発話を抑止し、「後の話」を追加した試験で、次回の入力には両方が含まれることを確認した。これは会話差分に関する既存のプロバイダー別の違いで、Claudeの送信量削減は評価していない。

追加で、身体あり・なしの両方で模擬時計の沈黙タイマーを10秒、揺らぎ0、予算1に設定し、最初の転写から4秒後に発声を禁じた直感を2回連続で実行した。本文が返っても合成は0回、Discord資料・保存文書・作業結果の取得は各0回。元のタイマーのまま10秒で沈黙に対する発火要求が1件出た。抑止した内容を相手が聞いていない旨を同じセッションの次の問い合わせに一度伝え、以後は繰り返さないことも確認した。

## 総合判定　Wave 2 合格

独立レビュー2巡、差し戻し1回。B・Cは初回に合格、Aは待機手動応答と通常判定の重複を修正して2巡目に合格した。最終版はA 338件、B 347件、C 129件の計814件すべて成功。再実行分、上記の追加の模擬試験、実装担当の広範囲な回帰試験は合計に加えていない。対象の追跡済みソースと試験は `git diff --check` でも問題なし。

確認範囲は専用ツリーでの模擬撮影・模擬推論・模擬再生と各実装の接続まで。配信・Discordの本番経路への注入、指定窓とVCの切替、場別の設定・表示はWave 3で確認する。実窓の負荷、長時間の慣れ、実際の応答時間、本人が後から同じ出来事を思い出せるか、口数やテンポはWave 4以降の確認事項。
