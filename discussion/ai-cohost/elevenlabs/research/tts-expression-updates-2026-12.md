# ElevenLabsの感情表現とチャッピーの読み上げ

2026-12-18 調査、Sylph。対象は[10月のTTS調査](tts-controls-2026-10.md)以降。公式の[更新履歴](https://elevenlabs.io/docs/changelog)で確認できた最新項目は12月14日、関連する公式発表は12月16日まで。日付のない仕様ページは調査日に参照した。今回、音声生成・試聴・設定変更は行っていない。

**いまの声で「えっ、ほんとに？」を嬉しそうにも不安そうにも言い分けたいなら、すでに使っている v4 Turbo で試せる。** 12月の新情報で特に関係が深いのは、声そのものを設計する Voice Design v4 と、台本に音声タグを補う Studio の更新。今のチャッピーの声や、タグを付けないときの日本語の演技が自動的に改善されたという告知は確認できなかった。ユーザーが見た告知は一件に特定できていない。

## 何が変わったか

| 公表時期と公式資料 | 変更内容 | チャッピーとの関係 |
|---|---|---|
| 12月16日 [Voice Design v4](https://elevenlabs.io/blog/voice-design-v4)、[12月14日更新履歴](https://elevenlabs.io/docs/changelog/2026/12/14) | 声の作成・Remixに使うモデル。声質やアクセント、囁くような話し方など、特徴の再現性と別の台詞でも同じ人物に聞こえる一貫性を改善したと説明。アプリの作成・RemixとFlowsの声作成で既定に採用。 | たとえば「普段から少し笑みを含む声」という**声の持ち味**を作り込む候補。保存済みの「案3」に対する日本語での優位性は未確認。 |
| 12月14日 [Studio の Enhance text](https://elevenlabs.io/docs/changelog/2026/12/14) | StudioのEleven v4の台本ブロックに、ため息などの音声タグを補える。 | **この一言をどう演じるか**の指示を台本に加える機能。チャッピーが文を送るWebSocketでの自動付与は記載されていない。 |
| 12月14日 [Voice Changer v2](https://elevenlabs.io/docs/changelog/2026/12/14) | 元の録音のリズム、音の高低や抑揚を目標の声に移す精度を改善。ElevenCreativeの「Expressive」は歌やキャラクターの演技などに使う。 | 演技済みの録音を入力する用途。チャッピーが作ったテキストを読み上げる経路とは入力が異なる。 |
| [11月17日](https://elevenlabs.io/docs/changelog/2026/11/17)・[12月7日](https://elevenlabs.io/docs/changelog/2026/12/7) ElevenAgents | 11月にRealtime agentsが `tts.expressive_mode` の設定を反映。12月に新規エージェントの初期値を `false` に変更。 | [製品ガイド](https://elevenlabs.io/docs/eleven-agents/customization/voice/expressive-mode)には、エージェントのTTSとしてv4 Turboを選択すると自動で有効になるとの記述もある。新規作成時とモデル選択時を区別する。直接の音声合成APIにこのスイッチがあるという根拠にはならない。 |

Voice Design v4のIDは **`eleven_ttv_v4`**。アプリとAPIでは既定値が異なる。[新規作成API](https://elevenlabs.io/docs/api-reference/text-to-voice/design)の既定は `eleven_multilingual_ttv_v2`、[Remix API](https://elevenlabs.io/docs/api-reference/text-to-voice/remix)の既定は `eleven_ttv_v3`。APIでv4を試すならモデルを明示する。Remixの `prompt_strength` は元の声の編集強度で、v4の既定は0.6。強くすると元の声の印象が変わり得る。候補を試聴してから保存できる。[Remixの公式ガイド](https://elevenlabs.io/docs/overview/capabilities/voice-remixing)

## すでに使える表現と、今回の更新を区別する

- [9月28日に登場したEleven v4とv4 Turbo](https://elevenlabs.io/docs/changelog/2026/9/28)は台詞を音声にするモデル。リアルタイム用の **`eleven_v4_turbo`** は[日本語とText to Dialogue WebSocketに対応](https://elevenlabs.io/docs/overview/models)。12月14日にはv4系の対象言語が35増えた。日本語は10月にすでに使えていた。
- [音声タグの公式解説](https://elevenlabs.io/blog/elevenlabs-audio-tags-list)は9月30日公開、11月23日更新。v4 Turboを含むAPIで台詞の中に角括弧の演出指示を書ける。感情名、話し方、笑いなどの声による反応を自然言語で組み合わせられる。公式の[感情別の試聴ページ](https://elevenlabs.io/emotional-range)は演技の参考になる。記事の更新日だけからモデル更新日を推定しない。
- [公式のv4向け指針](https://elevenlabs.io/docs/overview/capabilities/text-to-speech/best-practices)では声の性質と句読点も演技に影響する。曖昧なタグが効果音として扱われることもある。日本語本文で、英語と日本語の指示が同程度に効くかは未確認。

## 手元の根拠

**声を作るモデルと、台詞を読むモデル**　[10月18日の実験](../experiments/02-tts-voice.md)でチャッピーの「案3」を作ったのは Voice Design v3（`eleven_ttv_v3`）。今その声で毎文を読むのは v4 Turbo（`eleven_v4_turbo`）。今回の Voice Design v4 は前者の後継にあたる。

**過去の試聴**　同じ実験でv4とv4 Turboは案3の声を保った。日本語の台詞の先頭に英語で `[laughs]`、`[excited]`、`[whispers]` を付け、笑い・はしゃぎ・囁きを聞き分けられた。タグの文字は読まれなかった。この試験はTTSのHTTPストリーミング。現在の配信経路で同じ効果や速度が出るかは別に確認する。

**現在のコード**　[ElevenLabs音声エンジン](../../../../apps/soul/agent/src/voice/engines/elevenlabs-voice-engine.mjs)の既定は案3、v4 Turbo、日本語、24 kHz PCM。接続時に声と任意の `voice_settings` を送り、`pump()` が文ごとに `inputs` と `flush` を送る。[Text to Dialogue WebSocket仕様](https://elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket)でも `voice_settings` は初回メッセージのみ。文ごとに演じ分ける制御点は本文中のタグや句読点になる。今回調べた仕様に、文ごとの感情強度や `expressive_mode` を渡す専用フィールドは見当たらない。

**口パクとの関係**　[文字時刻の調査](lipsync-inputs-2026-10.md)では笑い声とタグの区間がほぼ重なった。[口パクの処理](../../../../apps/soul/agent/src/voice/engines/elevenlabs-timeline.mjs)は角括弧のタグを読みから外し、タグ区間の口を閉じる。台詞の抑揚を変える指示と、笑い声そのものを出す指示では、映像との相性も別々に見る必要がある。

## 次に確かめるなら（未実施・採用未決）

1. 同じ案3・同じWebSocketで「えっ、ほんとに？」を、指定なし、`[delighted]`、`[nervous]` で複数回聞き比べる。これは比較用の例。今の声らしさを保ったまま演じ分けられるか、次の文まで意図せず感情が続かないか、声の出始めが遅れないかを見る。笑い声は別に口の動きも確認する。
2. 普段の声自体を変えたくなった場合に限り、案3を残してVoice Design v4でRemix候補を作る。演技指定と声の変更は別の試験にする。音声タグを選ぶ役割を誰に持たせるかは、この調査では決めていない。
