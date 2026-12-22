# 視覚の直感と沈黙の選択　Wave 1 独立レビュー

2026-12-22、Review-Sylph。[計画](../../orchestration/visual-intuition-live-wave-plan.md)・[配信での合意](../../../cognition/visual-intuition-live.md)・[経験と保留](../../../cognition/visual-intuition-experience.md)に照合。以下は専用作業ツリーのルートで Node.js v24.19.0 を使用した結果。

## A　方式Bの増分検出と慣れ　合格

[検出器](../../../../../apps/soul/agent/src/visual-intuition/detector.mjs)、[経験の確定](../../../../../apps/soul/agent/src/visual-intuition/visual-intuition.mjs)、[慣れ](../../../../../apps/soul/agent/src/visual-intuition/habituation.mjs)を[録画の検出仕様](../../../../../apps/soul/experiments/visual-intuition/DETECTOR.md)・[経験仕様](../../../../../apps/soul/experiments/visual-intuition/EXPERIENCE.md)と照合。製品コードの依存はこの3モジュール内で完結する。録画比較用スクリプトが既存の実験コードとローカル録画を読み込む。

```powershell
node --test apps/soul/agent/src/visual-intuition/habituation.test.mjs apps/soul/agent/src/visual-intuition/visual-intuition.test.mjs
node apps/soul/agent/scripts/verify-visual-intuition.mjs
```

単体16件すべて成功（同一窓の復帰に関する追補2件を含む）。各5分の録画を計9,000枚処理し、[採用値16・0.38・0.7の実測](../../../experiments/visual-habituation.md#二人が選んだ設定での追加測定)と一致。全83件について元候補、代表、起点と確定時刻、照合可否、上位5件、直接の参照先、分類、回数、減衰、採否を丸めず比較した。

| 録画 | 区画反応 | 確定 | 残った直感（前半＋後半） |
|---|---:|---:|---:|
| arknights | 70 | 25 | 15（12＋3） |
| elden | 99 | 44 | 30（15＋15） |
| endfield | 26 | 14 | 10（4＋6） |

追加で、各録画の保存済み `analysis.json` に対し、製品の `createDetector(16)` の出力を判定可能な各2,967枚の全144区画で比較し、一致した。欠落の追加試験は同じ各3,000枚で `tick % 137 === 89 || tick % 337 < 11` のときに実験の検出器へ null を渡し、製品側はその tick を飛ばした。録画末尾は製品側に `observe(3000, null)` を与えた。実験の検出結果から `buildExperiences` と `applyHabituation` で再集計し、双方とも検出3・類似度0.20・係数0.7で確定分を照合。順に70・91・24件、計185件が一致した。うち照合不可は31・41・11件。これらはレビュー時のメモリ上の追加照合で、上記2コマンドの件数には含めない。

- 最初の候補 s から [s, s+20) を固定し、s+20 の新規候補を次に回す。特徴は [s−10, s+20) の連続30枚。欠落を含む経験は等倍で一度だけ確定し、照合履歴には加えない。以前の完全な経験は残る。`reset()` で未確定分・履歴・番号が消える。`resetShortTerm()` は検出器・直近の特徴・未確定分を捨て、確定済みの履歴・番号・時計を保つ。
- 実装上の選択として、年齢は確定時刻の差で計る。各経験の寄与は60分まで1、75分で0.5、90分で失効する。生存する同じ分類の過去寄与の合計を係数の指数とする。類似度の順位は生存中の特徴で求め、分類は見送りを介してもつながる。先頭の失効後は残る最古の経験を先頭にし、失効した特徴・回数・参照先を引き継がない。
- 長い観測停止をまたぐと復帰時に元の締切で確定した結果が返り得る。Wave 2 で画像の世代・寿命を消費前に確認する。長時間の照合負荷は Wave 4 の対象。


## C　指定窓の観測と画像の保持　合格

[WGC仕様](../../../../../apps/soul/agent/native/wgc/README.md)と [C++側](../../../../../apps/soul/agent/native/wgc/wgc.cpp)、[通信](../../../../../apps/soul/agent/src/eyes/wgc-capture.mjs)、[共有セッション](../../../../../apps/soul/agent/src/eyes/window-capture-session.mjs)、[場の撮影経路](../../../../../apps/soul/agent/src/cockpit/venue/window-capture.mjs)、[観測](../../../../../apps/soul/agent/src/eyes/visual-observation.mjs)を確認した。

```powershell
node --test "apps/soul/agent/src/eyes/*.test.mjs"
```

103件すべて成功。内訳に観測・共有セッション・通信の40件と通常履歴・OCRスケジューラの17件を含む。実装担当がWGCビルドに成功し、レビュー側では成果物の存在を確認。実窓の撮影、再ビルド、実時間の負荷測定はこのレビューでは行っていない。

- 指定した場と窓だけを使い、未指定・曖昧・切断・固定先未確定で別窓や手動撮影に切り替わらない。窓の識別子、撮影世代、画像の期限を確認する。リサイズや最小化で撮影世代が失効すると、`onReset({ keepExperience: true })` で画像と短期観測だけを破棄する。復帰時にPID・HWND・プロセス開始時刻を照合し、同一なら時計と慣れを引き継ぐ。異なる場合は最初の有効な画像の前に `keepExperience: false` で全消去し、tick 0 から始める。
- 観測単独の `S` で再描画を待たず、通常撮影・履歴・OCR との同時要求は `G` で通常の更新待ちを維持する。同じ画素からJPEGと白黒画像を作り、観測以外に白黒画像を渡さない。先に送った観測要求に後発の通常撮影を合流させない。処理中の1回の撮影・圧縮は待ち得るため、実効頻度と前景取得への影響は Wave 4 で測る。
- 100msを基準にし、200ms以上遅れた画像は欠落として次の時刻へ進む。判定中と保留中はそれぞれ起点・途中・最新の最大3枚を保持する。1枚の上限はBase64で2,097,152文字。起点90秒、最新10秒のいずれかで失効する。これらは実装上の選択。消費しても取得済みの画像は失効まで使えるため、送信直前に `peek()` の返り値の `isCurrent()` を再確認する。
- レビュー時に模擬時計でAとCを追加接続した。初期値0の白黒画像で tick 43・63 に順に区画0・5を輝度120に変更し、各時刻で確定を先に処理してから起点を登録した。確定は63・83、保留画像は43・63・83の順。消費直後は有効で、撮影元の世代失効と同時に画像が無効になった。
- 同一窓の復帰に関する方針追補後、A・Cを再確認した。模擬時計で tick 43 に1区画を輝度0から120へ変え、63で確定、64で最小化し、復帰後も同じ入力を繰り返した。2件の確定時刻の差が30秒・75分・90分のとき、同一窓では実効回数が順に2・1.5・1。別窓で30秒の場合は番号0、実効回数1から再開し、全4条件で消費済みの古い画像も失効した。単発の欠落や遅れだけでは画像を取り消さず、世代と期限の検証を続ける。

## B　通常会話でも本人が黙れる経路　2回目に合格

[共通の教え](../../../../../apps/soul/agent/skills/silence.md)、[逐次処理と一括処理](../../../../../apps/soul/agent/src/mind/incremental-sentence-tag-buffer.mjs)、[通常・画像付きの応答処理](../../../../../apps/soul/agent/src/mind/fire-orchestrator.mjs)、[Codex](../../../../../apps/soul/agent/src/mind/codex-session.mjs)・[Claude](../../../../../apps/soul/agent/src/mind/llm-session.mjs)の終了判定、発話とCockpitの表示を確認。Decisionの選択肢に変更はない。

`apps/soul/agent` で以下を実行した。

```powershell
node --test src/mind/fire-silence.test.mjs src/mind/fire-scheduler.test.mjs src/mind/incremental-sentence-tag-buffer.test.mjs src/mind/codex-session.test.mjs src/mind/fire-orchestrator.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/mind/llm-session.test.mjs src/mind/soul-skills.test.mjs src/mind/wording-discord-c.test.mjs src/mind/wording-discord-f.test.mjs src/voice/speech-streamer.test.mjs src/cockpit/settings-details.test.mjs src/cockpit/view-logic/control.test.mjs src/cockpit/view-logic/conversation-instruction.test.mjs src/cockpit/view-logic/ghost.test.mjs
```

初回の関連試験470件はすべて成功。通常の単独合図では身体あり・なしとも音声合成・再生・発話モーション・会話行が発生せず、タイマーは直前の会話から進んだ。模擬Codexでは画像を見た後に同じスレッドで会話差分を受け渡し、モデル側の中断では既読を進めない。模擬Claudeでは失敗本文を発話せず、中断と失敗を識別した。本文に合図や依頼が混ざる場合は通常文を応答完了前から再生し、依頼を残した。実プロバイダーでの記憶や本人の意図は未評価。

初回の追加確認では、[沈黙試験](../../../../../apps/soul/agent/src/mind/fire-silence.test.mjs)と同様に模擬エンジンとプレイヤーで、身体なし・逐次再生を使い、応答をUTF-16の1単位ずつ `onTextDelta` に渡した。次の誤発話を再現し、修正を依頼した。

- `<s\u{E0100}ilent>` で補助面の不可視文字を分割すると目印が音声合成に渡り、会話行も残った。先頭に同じ文字を置いた場合は空応答になった。
- `<silent><s` と `<silent>\n<` で未完の末尾、`<silent>。` で句点だけが音声合成に渡った。通常文の比較表現と区別して扱う必要がある。

2回目は上記コマンドで追加2件を含む472件すべて成功した。不可視文字の照合をコードポイント単位に変更し、末尾の上位サロゲートを次の受信まで保留する。本文の有無を応答全体で判定することで、目印と句読点・未完の断片だけの応答を読み上げず、通常の比較表現 `a<s` と `1 <` は維持する。

初回と同じ模擬Fireで指摘した5入力と通常のゼロ幅文字・重複の計7入力を再試験。空白や不可視文字を含む単独合図は `intentional-silence`、重複・未完・句点付きは `empty-reply`。全7入力で発話なし、音声合成0件、会話行の追加0件だった。さらに単独合図・断片・比較表現・絵文字と2種類の依頼を含む通常文の計10入力を、UTF-16の全2分割位置でメッセージの締めを挟んで照合した。計132組すべてで本文・依頼・原文の位置が一括処理と一致した。

## 総合判定　Wave 1 合格

レビュー2巡、差し戻し1回。A・Cは初回に合格し、同一窓での復帰方針の追補も再確認した。Bは初回の誤発話を修正し、2巡目に合格した。レビュー側の最終試験はA 16件、B 472件、C 103件の計591件と3録画の照合。実装担当の広範囲の試験や同一試験の再実行は加算していない。

Wave 2 では、保留の一度だけの消費、通常会話との合流、送信直前の画像の世代・期限の再確認、自発発話OFF時の思考を接続して確認する。実機での負荷、実際のモデルが黙って見たことを後で思い出せるか、口数やテンポについての本人評価は未確認。今回の合格範囲は独立した基盤と模擬応答による既存会話の回帰確認まで。
