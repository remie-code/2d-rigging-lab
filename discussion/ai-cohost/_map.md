# AI Cohost Map

- [声から来る短期的直観](cognition/auditory-intuition.md)　2027-01-02。[録画3本の試算](experiments/auditory-intuition-voice-2027-01.md)。[実装計画](implementation/orchestration/auditory-intuition-wave-plan.md)はWave 3まで[完了](implementation/waves/auditory-intuition/completion.md)。[印だけの配信](experiments/auditory-intuition-first-stream-2027-01-02.md)も実施。次の配信で、本人につないだ反応を確かめる。
- [1月1日のアークナイツ配信と推論負荷](cognition/long-term-intuition-live.md#2027-01-01-アークナイツ配信と推論負荷)　直観による推論658回のうち477回は発話なし。体験を優先して現状維持。

- [絵文字と後続文の合成失敗による発話中断](architecture/speech-failure-isolation.md)・[3 Waveの計画と進行](implementation/orchestration/speech-failure-isolation.md)

- [チャッピーの3D自律演技計画](implementation/orchestration/chappy-stage3d-wave-plan.md)　W0〜8。W3で本人が代表演技を比較する。
- [3Dの発話演技・ニュートラル姿勢・視線](architecture/stage3d-neutral-gaze.md)　2027-01-01。[52本と視線の比較結果](experiments/stage3d-neutral-gaze.md)。画面を見る3姿勢は映画館版を支持。Player未統合。
- [チャッピーの3D演技と姿勢の引き継ぎ](architecture/stage3d-motion-continuity.md)　2026-12-29。制作と再生を分担する方式Cを支持。[6通りの移行と表情更新の試作](experiments/stage3d-motion-continuity.md)まで。製品未統合。

- [長期的直観の試用条件](cognition/long-term-intuition-live.md#2026-12-29-試用条件の更新)　[区間と感度の比較](experiments/long-term-intuition-windows.md)からD6・直近8発言・0.70を選択。[4 Wave合格・実機待ち](implementation/orchestration/long-term-intuition-d6.md)。
- [長期的直観を本人に届ける](cognition/long-term-intuition-live.md)　[照合結果](experiments/long-term-intuition-sequences.md)から[無言検索と実運用の6 Wave](implementation/orchestration/long-term-intuition-live-wave-plan.md)へ。
- [長期的直観の録画実験](cognition/long-term-intuition.md) → [「マジで」から始まった読み合わせ](cognition/recall-cues.md)　12月28日。経験の流れと将来の手掛かりを比べる前提。

- [写真の思い出しと整理役の関連付け](memory/photo-recall-2027-01-01.md)　2027-01-01。別の話題の日記に残った写真の想起と、検索時間の実測。
- [チャッピー自身による一日の振り返りと絵日記](memory/reflection-and-photo-diary.md)　12月27日。本人の振り返りから後日写真を見直すところまで[合成資料で確認](implementation/waves/reflection-photo-diary/wave-5-c.md)。
- [長期的直観の前に](cognition/medium-term-intuition.md#長期的直観の前に)　中期の追加実装を保留。[直観の先行研究と日記の調査](research/intuition-2026-12/_map.md)。
- [視覚の直感と黙る選択](cognition/visual-intuition-live.md)・[実配信に向けた4 Wave](implementation/orchestration/visual-intuition-live-wave-plan.md)

- 会話本文とチャッピー自身の頼みごと（2026-12-13）　[表情タグ・旧意図タグを廃止する理由と境界](architecture/conversation-requests-only.md)・[2 Wave の計画と進行](implementation/orchestration/conversation-requests-only-wave-plan.md)

- チャッピーのニュートラルと演技の余韻（2026-12-13）　[体験・責務の合意](architecture/contextual-neutral-motion.md)・[方式③の比較](experiments/neutral-continuity.md)・[3 Wave の計画と進行](implementation/orchestration/contextual-neutral-motion-wave-plan.md)

- Cockpit「準備・設定」の6タブとエラー調査（2026-12-13）　[合意](architecture/cockpit-settings-redesign.md)・[3 Wave の計画と進行](implementation/orchestration/cockpit-settings-redesign-wave-plan.md)

- 資産の配置・Git管理: [モデルと演技の構成管理規約](../model-authoring/asset-versioning-policy.md)（2026-11-14合意。再現できる動画・フレーム列等は追跡しない）。

> ユーザー×自律AIの共演配信構想(ai-cohost)に関する外部記憶の入口地図。

## 1. Scope

ユーザー(自作モデル+フェイストラッキング)と、完全自律のAI(別モデルを自律駆動)が、二人で一緒に配信し、人間とAIの間で自然な音声会話が成立する状態を目指す構想。

当初MVP(Private Authoring-to-Viewer Prototype)の全達成後(2026-07-10 ユーザー宣言)の次期構想であり、既存資産(runtime-player、決定論ランタイム、リップシンク、Fable制作モデル)の上に載る。

Editor本体のauthoring UX、モデル制作そのもの(model-authoring)、Runtime Playerの既存機能はこのトピックの責務ではない。

## 2. Directory Map

| Path | Role | Status |
|---|---|---|
| [cognition/](cognition/_map.md) | 経験・注意・想起・思考・表現と[場をまたぐ会話](cognition/conversation-continuity.md) | [白銀の城の実運用](experiments/visual-intuition-silver-palace-2026-12-22.md)・[設定を維持する判断](cognition/visual-intuition-live.md#白銀の城で使った後の判断) |
| [配信画面と準備（vmodel）](../../../vmodel/discussion/design/stream-overlay-editing.md) | 二人の配置、配信対象ごとの編集、OBSとの分担 | 設計と実装は vmodel で管理する |
| [game-dialogue/](game-dialogue/_map.md) | 配信者が黙読で進めたゲームの台詞を、チャッピーも次の会話で踏まえられるようにする | 2026-11-21 配信の場と接続。録画・Windowsの隔離した場で確認済み、2026-11-22に配信者が文字起こしは概ね意図どおりと確認 |
| [concept/](concept/) | 目標像、成功基準、非目標、4トラック/MVP境界との関係 | Created |
| [premises/](premises/) | ユーザー合意済みの前提・制約 | Created |
| [research/](research/) | 調査事実(外部技術地形、先例、内部統合点、費用試算) | Created |
| [architecture/](architecture/) | 設計方向・設計判断(会話パイプライン、操縦チャネル、生理層、モデルホスト) | Created |
| [implementation/](implementation/) | 実装フェーズの計画・実行成果物(runtime-player方式) | Created(2026-07-10)。**C1〜C7全閉鎖=器の完成**。S1〜S7実装済み(S7は`/live/<id>`実配信30分ノーブレイクで実ゲート実質合格)、操縦席改定・口数/コーディ語彙も閉鎖。S8安全弁は実装/機械ゲート済みだがkill実射・通常発話無退行の人間ゲート待ち。多頭化・配信間記憶も実装済みだが各最終人間ゲートを残す。 |
| [soul/](soul/) | S系列の前提討議・モデル/記憶判断・残るゲート | Created(2026-07-12)。①②は裁定済みクローズ(主経路=Max 20x+Agent SDK/パイプラインAccepted)。現行registryは4頭。brain-swap/stream-memoryの最終人間ゲートとpersona/S9声確定が残る。 |
| [experiments/](experiments/) | 魂の実測(枠消費・レイテンシ・会話品質)。S系列の常設計器 | **Created(2026-07-12、S1 Domain C)**。初回=[experiments/s1-first-light.md](experiments/s1-first-light.md)(tools:[]無効実証・apiKeySource=none・常駐初期化≈1.9s・warm ask~3.2s・synthesis~1s) |
| [decisions/](decisions/_map.md) | 子トピック群: OpenAI Decisions API 等で知覚・演出を判定する(視線注視先・反応判定・音声タグ選び) | **Created(2026-10-12)**。gaze-target は一区切り(4x3粒度で推定可)、reaction-trigger は合意済み・未着手 |
| [elevenlabs/](elevenlabs/_map.md) | チャッピーの文字起こし・読み上げの調査と評価 | 10月のSTT・TTS実験、声の差し替え、12月の感情表現に関する更新調査（2026-12-18） |
| [memory/](memory/_map.md) | 子トピック: 配信をまたぐ記憶(構造化・オンデマンドの思い出し・きっかけで思い出す・記憶の整理) | **2026-11-06 確認**。思い出す流れは人間ゲート合格。整理役 A〜D は実装・マージ済み、Domain D 後の自然実行と目次の確認を来週へ残す |
| [discord-vc/](discord-vc/_map.md) | 子トピック: 配信の外で、仲間内の Discord VC にチャッピーが Bot として参加する | **Created(2026-10-30)**。調査と体験の整理(配信モードの組み直しを含む)は一区切り。進め方は受信の試し → 配信の組み直し → Discord(scope §15)。受信の試しは合格(2026-10-31)、次は組み直しの設計 |

AIのキャラクター・声・身体の設計を始める段階で `persona/` を、ユーザー合意のうえ追加する。

## 3. Reading Routes

- 「音声を渡し続けると返事が遅くなる？」は [実配信と合成音の計測](experiments/audio-latency-2026-12/README.md) へ。圧縮直後を除いた非キャッシュ入力の偏りと再集計方法を記録。2026-12-13 時点で様子見。
- 「チャッピーにもゲームやココフォリアの音を聞かせたい」は [合意](architecture/window-audio.md)・[楽曲判定の実験](experiments/window-audio-probe-2026-12.md)・[実装計画](implementation/orchestration/window-audio-wave-plan.md) へ。
- 「声色や沈黙までチャッピーに渡すとどうなる？」は [合意](architecture/direct-audio.md)・[事前実験](experiments/direct-audio-probe-2026-12.md)・[配信と Discord の計画](implementation/orchestration/direct-audio-wave-plan.md) へ。
- [選択窓のWGC移行・撮影状態表示](implementation/orchestration/soul-wgc-wave-plan.md)（2026-12-20、4 Wave）。[合意](architecture/window-capture.md)・[白銀の城の実験](experiments/silver-palace-wgc-2026-12.md)
- 「チャッピーが返事をするとき、ゲーム画面の直前の動きまで見られる？」は [合意](architecture/vision-history.md)・[実装計画](implementation/orchestration/astra-63-vision-history-wave-plan.md)・[実験](experiments/codex-video-path-probe-2026-12.md)・[調査](research/vision-video-input-2026-12.md)。6.3 Astra の追加と独立に、既定で静止画3枚を使う。
- 「チャッピーと出かける／家で話す」「安全に視界を共有できるデバイス」は [real-world-companion/_map.md](real-world-companion/_map.md)。二つの体験と共通境界を合意(2026-11-16)。機器・映像経路・実装は未決。
- 「チャッピーの台詞からどう仕草を選ぶ？」は[読み上げる一文からの演技判定](concept/sentence-motion-decision.md)。意図タグの配信頻度、25文での比較、[声を待たせない実装と検証](implementation/waves/sentence-motion-decision/wave2-completion.md)を辿れる。配信者の実会話確認待ち。
- 「次にどのモーションを作る？」は [意味の分解と頻度の目安（2026-11-15）](concept/speech-motion-next-candidates-2026-11-15.md)。関心ゲーム版・理解頷き登録後の候補、既存集計の範囲、対象別の未制作を分けて読む。次の一本は未決。
- 「記憶整理はもう動いている？」は [memory/_map.md](memory/_map.md) から実装・マージ判断と自然実行の確認結果を読む。下記 8 月の状態要約だけで現在の記憶方式を答えない。
- 「咳払いが文字起こしに出る対処はどこまで？」は [research/_map.md](research/_map.md) の咳払いの導線から、実測・採用条件・実装と人のゲートを辿る(2026-11-06 更新)。
- なぜやるのか・何ができたら成功かを確認する場合は [concept/](concept/) を読む。
- 決定済みの前提(LLM品質要件、費用前提、決定性境界)を確認する場合は [premises/](premises/) を読む。
- 技術的な裏付け(先例、選定材料、統合点)を確認する場合は [research/](research/) を読む。
- 設計の現在の方向と未決の分岐を確認する場合は [architecture/](architecture/) を読む。
- 長発話時のControl Channel切断と、`fired`表示から音声再生開始までの遅延inventoryは [../reports/ai-cohost-fire-diagnostics/](../reports/ai-cohost-fire-diagnostics/) を読む。

## 4. Current State Summary

> 記憶についての以下の「直近3件の自動搭載」「人間ゲート未記録」は8月の旧方式の記録。現行方式は [memory/_map.md](memory/_map.md) を優先する。オンデマンドの思い出しは10/25人間ゲート合格、整理役は11/06マージ済みで、Domain D 後の自然実行を待つ。Directory Map の implementation/soul 行の stream-memory ゲート表記もこの旧時点に属する。

> **Current routing (2026-08-08):** C1〜C7は全閉鎖。S1〜S7は実装済みで、S7は `/live/<id>` 実配信30分ノーブレイクにより実ゲート実質合格。S8安全弁は実装済み(764/764緑・9レーンPASS)だが kill 実射/通常発話無退行の人間ゲート待ち。朗読と合いの手は887/887緑・1時間40分実配信の4点合格。多頭化(4頭)と配信間記憶は実装・機械ゲート済みだが最終人間ゲート記録待ち。実装の存在をゲート完了と混同しない。

- **知性/モデル**: 主経路の裁定は Max 20x + Agent SDK。現行 registry は Claude Opus / GPT-5.6 Terra / GPT-5.5 / GPT-5.6 Sol の4頭。初回体感は Opus > Sol ≒ 5.5 > Terra。多頭化の速度/品質・Claude無退行・rollout掃除の最終3点は未記録。
- **配信間記憶**: `memory.mjs` と起動時直近3件の自動搭載、20分checkpoint/手動/SIGINT、OFF止水栓を実装(957/957緑・6レーンPASS)。保存/次回搭載/OFF/手動記録の4点実射は未記録。

- 目標像・成功基準(「AIの間も含めてキャラの演出」)はユーザー合意済み(2026-07-10)。
- 実現可能性は調査で確認済み: 先例(Neuro-sama等)が商業水準で成立。会話LLMはOpus 4.8以上をユーザー決定、費用試算は月16配信で約$55〜110。
- **MVP境界の改定(案A)をAccepted(2026-07-10)、改定二号=特区憲章をAccepted(2026-07-11)**: 魂はリポジトリ内特区 `apps/<魂>` に住む(憲章6条: LLM・知覚は特区のみ/魂は契約のみimport/器は魂をimportしない=check:deps検証/決定論規律は特区非適用/秘密非コミット/特区のツールチェーンは自由)。特区外のLLM統合・知覚は引き続き禁止 → [concept/mvp-boundary-amendment.md](concept/mvp-boundary-amendment.md) §6。
- **振る舞いモデル(存在の解剖学)をAccepted(2026-07-10)**: 三層(生理/情動/知性)+一知覚、梯子(質感/単語/文)、演出エンベロープのパッケージ帰属 → [concept/behavior-model.md](concept/behavior-model.md)。
- **Runtime Player=モデルホスト、案(c)役割つき起動をAccepted(2026-07-10)**: 二役割(トラッキングホスト/自律ホスト)、起動UX(三つの扉)、生理自動/チャネル手動 → [architecture/runtime-player-model-host-roles.md](architecture/runtime-player-model-host-roles.md)。
- **会話パイプラインはAccepted(2026-07-12、S前提討議②)**: テキストパイプライン+二層設計「AIは全部聞くが全部では考えない」+知性のアクセスと文脈の器(Max 20x+Agent SDK・転写バッファが正)。出力側はC4〜C6契約へ接地済み。
- **C1 完全閉鎖(2026-07-10)**: 二役割の合成骨格(スロット基盤 / 役割合成 / 身元表示)を実装、3レーンレビュー PASS、回帰ゼロ、**パッケージ版手動ゲート全項目合格(ユーザー実施。二体同居・profile非混在・片方kill耐性・引数なしスタブ含む)**、上位判断7件裁定済み。既知制限: dev引数なし起動([implementation/orchestration/c1-wave-plan.md](implementation/orchestration/c1-wave-plan.md) Status)。
- **C2「身体が呼吸する(まばたき)」完全閉鎖(2026-07-11)**: 頭無しリゾルバの非破壊抽出(トラッキング経路も同一リゾルバ・等価性 golden)/ physiology 生成器骨格(Electron import ゼロ純関数・決定論 fixture)/ フレーム心臓(main 60Hz・autonomousHost composer 差し替え・実行時 role 分岐ゼロ)。機械ゲート green、3レーンレビュー全 PASS、**手動美的ゲート合格(ユーザー実施: 瞬きに違和感なし・OBS Browser Source 確認・トラッキングとの二体非干渉確認)**。普遍既定値の賭け(第一段の質感)は初戦勝利。
- **C3「視線と頭が生きる」完全閉鎖(2026-07-11)**: 決定論ノイズ/バネ基盤+ツマミ即時反映 config seam+blink 載せ替え(golden 不変)/ gaze・head・posture 振る舞い3種+結合3(目先頭後・大サッカード瞬き同期・体は頭の親)/ Physiology ページ+質感語スライダー(常時表示キャプション付き)+プロファイル永続化 / Stage Presence(姿勢連動、既定 Off、2乗ゲイン)。**手動ゲート全項目合格(ユーザー実施。追撃F=キャプション+知覚性ゲイン拡大を経て「完璧だ」)**。これで**器の生理層(C2+C3)は完成**——魂ゼロで、瞬き・視線・頭・姿勢が生き、ツマミで質感を調整できる。
- **C4「外から動かせる(操縦チャネルv0)」完全閉鎖(2026-07-11)**: 契約の家(純JSON schema+やり取り例+TS型)/ loopback WS+token の操縦チャネル(手動開閉・hello・request/reply・拒否列挙6件)/ 心臓tickへの粗いオーバーレイprovider(TTL失効・切断→生理基底復帰、physiology純度不変)/ Channelページ+自律版Overview+degraded 6面解消 / **魂の特区 `apps/soul` の最初の住人=依存ゼロ参照ドライバ** + 持続駆動テスト(RTT p95≈1.5〜2ms)/ **特区方向ルール検査2ルール**(違反fixtureで赤を実証、composite `check` に連結)。レビュー全PASS(blocking 2件=Header degradedテスト欠落・方向検査の多行import検出漏れ、いずれもwave内充足)、**人間の一目確認合格(ユーザー実施)**。持ち越し: **Stage Presence×チャネル結合の裁定(C5冒頭議題)**+v0繰延5件([implementation/waves/c4/c4-followup.md](implementation/waves/c4/c4-followup.md))。
- **C5「合成が正しい」完全閉鎖(2026-07-11)**: スロット曲線状態機械(set/envelope統合・set既定ease-in 100ms)・実効値フィードバック・動く基底へのrelease(400ms)・Stage Presence実効値追従。人間ゲート合格(第一回不合格→診断→追撃G→再ゲート「滑らかに動く」)。教訓: 証人シナリオは知覚のために設計する。
- **C6「口が話せる」完全閉鎖(2026-07-12)**: 口グループ・タイムライン評価器(凸恒等の構造保証)・intent.speech(モーラ列)・時間仮説+再調音ディップ→Articulationスライダー(四層のプロファイル補正層へ昇格)。比較ゲート合格(「完璧だ」)。教訓: 配線の存在≠疎通。
- **C7「配信に乗る」完全閉鎖(2026-07-12)**: **waveなし・実装ゼロの検証のみで閉鎖**。OBS二体並走ゲート合格(ユーザー側=フェイストラッキング、AI側=生理。C4〜C6駆動もOBS目視済み)。既知制限=二体同時起動の負荷(未計測、[render-performance/player-survey](../render-performance/player-survey.md)の未解決質問への初データ。性能改善はスコープ外裁定)→ [implementation/orchestration/c7-closure-record.md](implementation/orchestration/c7-closure-record.md)。**これでC1〜C7全閉鎖=器の完成**。

## 5. Next Actions

> **Current next actions:** child maps are updated first; the remaining work is evidence capture, not reopening C/S implementation.

1. S8 kill human gate: 発話中即時停止・全発火拒否・一クリック復帰・通常発話無退行 ([implementation/orchestration/s8-wave-plan.md](implementation/orchestration/s8-wave-plan.md))。
2. 多頭化最終3点: 4頭の速度/品質体感、Claude無退行、配信後rollout掃除 ([implementation/orchestration/brain-swap-wave-plan.md](implementation/orchestration/brain-swap-wave-plan.md))。
3. 記憶の現行確認は [memory/_map.md](memory/_map.md) → 整理役の人間ゲート §3c。旧 [stream-memory 計画](implementation/orchestration/stream-memory-wave-plan.md) の保存/秘匿・次回自動搭載・OFF・手動/定期更新は、旧方式の確認項目として読む。
4. persona/S9: 声・人格の確定時期をユーザーが決める。身体/リグは model-authoring 責務。
5. 文字起こしの選択(whisper / ElevenLabs)を操縦席に入れる。耳の取り込み 50ms 化(現行は約 500ms ずつ届く。[research/ears-capture-buffer-2026-10.md](research/ears-capture-buffer-2026-10.md))と起動中表示の修正も同じ作業で行う。体験は合意済み → [implementation/screens/cockpit-stt-selection.md](implementation/screens/cockpit-stt-selection.md)。**実装済み・ユーザー確認合格(2026-10-16)**。

> 下記の番号付き履歴は各wave時点の記録であり、上記の現在キューを置き換える。

1. 実装は閉問題分解([implementation/closed-problem-decomposition.md](implementation/closed-problem-decomposition.md)、C1〜C7)に従う。進め方は一問題ずつ議論→実装→人間ゲート→完全閉鎖の直列(同§6)。**C1〜C4 は完全閉鎖(C1=2026-07-10、C2/C3/C4=2026-07-11)**。**C5「合成が正しい」も完全閉鎖(2026-07-11)**: スロット曲線状態機械(set/envelope統合+ease-in)・実効値フィードバック・動く基底へのrelease・Stage実効値追従。人間ゲート合格(「滑らかに動く」)。**C6「口が話せる」も完全閉鎖(2026-07-12)**: 口グループ・タイムライン評価器(凸恒等の構造保証)・intent.speech・時間仮説+再調音ディップ(Articulationスライダーでプロファイル補正層へ昇格)、比較ゲート合格([implementation/orchestration/c6-wave-plan.md](implementation/orchestration/c6-wave-plan.md))。**C7「配信に乗る」も完全閉鎖(2026-07-12、waveなし検証のみ)**: OBS二体並走ゲート合格([implementation/orchestration/c7-closure-record.md](implementation/orchestration/c7-closure-record.md))。**C1〜C7全閉鎖=器の完成**。魂の前提討議①②はクローズ、**S系列分解はAccepted(2026-07-12、[implementation/s-series-decomposition.md](implementation/s-series-decomposition.md)。S1〜S9・視覚=S5新設・留保付き)**。次の一手は **S1「一文が縦に貫通する」の議論→context-check**(着手と同時に `experiments/` 開設)。
2. persona/(存在の人格)を切る段階で、AIの身体のリグ要件を提示しmodel-authoringの既存手順で制作する。**「誰が作るか」は本トピックの設計事項ではない**(器はモデルの作者を知らない。ユーザー確認 2026-07-10)。

## 6. Unresolved Questions

| 項目 | 状態 |
|---|---|
| 成功基準「AIの間も演出」 | **Accepted(2026-07-10)** |
| MVP境界の明示変更 | **Accepted(案A、2026-07-10)** |
| 魂(オーケストレータ)の居場所(D1) | **改定: リポジトリ内特区 `apps/<魂>`(特区憲章6条、2026-07-11)**([concept/mvp-boundary-amendment.md](concept/mvp-boundary-amendment.md) §6。当初=別リポジトリ 案A) |
| アプリの形 | **解決: 案(c)役割つき起動(2026-07-10)** |
| プラットフォーム(D4) | **解決: YouTube(2026-07-10)** |
| 宛先判定の初手(D6) | **解決: キー操作から、実機ゲートを経て段階的自動化(2026-07-10)** |
| Variant切替のAI制御面包含(D7) | **解決: 当面対象外(2026-07-10)** |
| AIの身体(モデル)の制作者 | **本トピックの設計事項ではないと確認(2026-07-10)**。persona確定後にリグ要件を添えてmodel-authoring手順へ |
| 知覚の段階の具体化 / 情動層の状態語彙 / 第二段のFable検証方法 | 未決([concept/behavior-model.md](concept/behavior-model.md) §8。情動語彙は変調payloadの前提でもある) |
| **魂の知性のアクセス経路**(API従量 vs Max枠/Agent SDK) | **裁定済み(2026-07-12): 主経路=Max 20x+Agent SDK**。実効枠/レイテンシは `experiments/` で監視し、制度変更・費用枠は再確認する([soul/llm-access-path.md](soul/llm-access-path.md) §6) |
| S8 kill human gate | **未実施**。機械実装/764緑・9レーンPASS。即時停止・全発火拒否・復帰・通常発話無退行の実射を残す |
| 多頭化の最終人間ゲート | **未記録**。4頭実装・初回体感あり。速度/品質・Claude無退行・配信後rollout掃除を確認する |
| 配信間記憶の人間ゲート | 旧 stream-memory 方式は8月時点で未記録(957緑・6レーンPASS)。現行の思い出す流れは10/25合格。整理役の残る確認は [memory/_map.md](memory/_map.md) から人間ゲート §3cへ |
| persona / S9 相槌の声 | **未着手**。自己名「コーディ」は実装済み。声・人格の確定時期をユーザーが決め、身体はmodel-authoringへ渡す |
| 役割別userData分離・ポート割当の具体方式 | **解決: プロファイルスロット方式+スロットごと自動採番(2026-07-10)**([implementation/orchestration/c1-wave-plan.md](implementation/orchestration/c1-wave-plan.md) Status) |
| **話し始めの判定と配信の合いの手** | 発話判定は配信・Discordで運用中。戦闘の好機や驚きに相方が声を重ねるD案を配信の全口数に実装し、実配信で反応の改善を確認。[発話判定の地図](decisions/speak-now/_map.md) |
| **監視条件(常設)**: S2S級応答+カスタムキャラ声+外部アバター同期面の三点が揃った製品の出現でS2S再評価 | 監視中([research/gpt-live-impact-2026-07.md](research/gpt-live-impact-2026-07.md) §4。GPT-Live/Gemini Liveは三点未達で採用転換なし) |
