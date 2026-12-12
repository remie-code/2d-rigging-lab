# チャッピーの発話に直前のゲーム映像を渡す可能性

調査日 2026-12-12（日本時間）。発話が決まったときにチャッピーが見るゲーム画面を、現在の静止画1枚から短い時系列に広げるための調査。既存の[画面取得の遅延](vision-capture-latency-2026-10.md)と[長時間配信での文脈増加](context-growth-2026-10.md)の続き。

GPT-6.3 Astraの動画理解は公開済み。ファイルを添付できるWork／Codexの機能と、Responses APIの`video_read`がある。現行Soulの公開App Server入力で扱える視覚素材は画像で、動画の入力型は手元の新旧バイナリでも確認できなかった。配信で先に知りたいのは、発話直前の変化が短い時系列で伝わるかと、最初の声までの間を保てるか。

## OpenAIの一次情報

| 対象 | 確認できたこと |
|---|---|
| 2026-12-11の発表 | GPT-6.3 Astraは動きと音の関係を扱い、複数フレームをまとめた表現でトークン量を抑えられる。必要な区間はより高いフレームレートで読み直せる。モデルと録画理解をChatGPT／Codexに段階展開し、開発者向けにはResponses APIとAgents APIを案内。 [発表](https://openai.com/index/introducing-gpt-6-3-astra/)・[API変更履歴](https://developers.openai.com/api/docs/changelog) |
| Work／Codexの添付 | 対応アプリ・アカウント・モデルでMP4／WebMを添付できる。ヘルプの上限は512 MB。読む区間は選択され、短い動きや小さい文字が抜けることがある。ChatGPT Voiceのライブ映像や画面共有は別の経路。モデルの配布と動画機能の提供条件は各ヘルプで確認する。 [動画添付のヘルプ](https://help.openai.com/en/articles/20001708-analyze-uploaded-videos-with-video-understanding)・[Work／Codexのヘルプ](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) |
| モデルと公開API | モデルページのモダリティ欄はテキスト・画像・音声。Responsesでは音声を直接渡せる。動画は`input_video_reference`と`video_read`で渡す。サーバー実行ではFiles APIのファイルを参照し、クライアント実行では指定区間の時刻付きフレームと、要求に応じて音声を返す。再読と追加の往復があり得る。クライアント実行では元動画をアップロードせずに済むが、返したフレームや音声はAPIへ送られる。課金対象は処理したフレーム・音声で、再読分も含む。 [モデル仕様](https://developers.openai.com/api/docs/models/gpt-6.3-astra)・[動画理解ガイド](https://developers.openai.com/api/docs/guides/tools-video-understanding) |
| 公開Codex App Server | `turn/start.input`のガイドはテキストと画像を例示。0.169.1と0.177.3の公開`UserInput`型はテキスト・画像・音声等で、動画の入力型は未掲載。ChatGPTログインのCLIで6.3を選ぶには公式案内で0.177.1以上。0.177.3の同梱モデルカタログでは6.3が既定。CLIのモデル提供と動画の受け口は個別に確認が必要。 [App Server](https://learn.chatgpt.com/docs/app-server#turns)・[0.169.1の型](https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs/app-server-protocol/schema/typescript/v2/UserInput.ts)・[0.177.3の型](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/app-server-protocol/schema/typescript/v2/UserInput.ts)・[CLIの変更履歴](https://learn.chatgpt.com/docs/changelog)・[CLIの対応条件](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) |

OpenAIが「ネイティブ」と呼ぶ動画理解には、区間を読む専用ツールとフレームをまとめて扱うモデルの能力が含まれる。本調査では、動画ファイルを渡せるか、クライアントが選んだ複数の静止画を渡せるか、専用ツールがその動画を読み直せるかを個別に見る。

## Soulの現行経路

- **先に発話を決め、その後で撮る。** speak-nowは会話バッファ由来のテキストをDecisionsへ送り、待機・相槌・応答を判定する。発話へ進むと`vision: "preferred"`を指定する。コメント反応も同指定。従来の予定発火では沈黙発火が`vision: true`、その他は`preferred`。Fire受理後に`thinking`へ移り、対象窓を1枚撮ってから会話モデルへ送る。手動視覚・沈黙の`true`は撮れなければ中止し、`preferred`は対象なし・取得失敗時にテキストで続行する。 [判定と発火](../../../apps/soul/agent/src/cockpit/cockpit-server.mjs#L4449)・[Decisionsの入力](../../../apps/soul/agent/src/mind/speak-now-decisions.mjs#L275)・[発火指定](../../../apps/soul/agent/src/mind/self-fire-request.mjs#L3)・[キャプチャと分岐](../../../apps/soul/agent/src/mind/fire-orchestrator.mjs#L1844)
- **配信の視野は設定された窓。** 配信用の視覚ターゲットを使い、常駐キャプチャが対象タイトルから窓を取り、`GetWindowRect`と`PrintWindow`で長辺1024のJPEGを作る。常駐キャプチャが使えないときは都度起動のキャプチャ経路がある。現行Fireではこの対象窓の過去フレームは取得しない。 [配信の視覚ターゲット](../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs#L141)・[常駐キャプチャの接続](../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs#L939)・[窓の取得](../../../apps/soul/agent/src/eyes/resident-capture.mjs#L105)
- **画像は会話モデルのターンへ。** FireはJPEG、会話窓と視覚指示のテキストの順に`session.ask`へ渡す。Codexセッションは画像を一時ファイルに書き、`localImage`とテキストを`turn/start`へ送る。変換は画像ブロックを複数通せる構造で、ゲーム窓の視覚発火が組み立てるブロックは1枚。記録用のサムネイル通知とモデルへの入力は別に扱われる。 [会話モデルへの注入](../../../apps/soul/agent/src/mind/fire-orchestrator.mjs#L1679)・[入力の変換](../../../apps/soul/agent/src/mind/codex-session.mjs#L307)・[ターン送信](../../../apps/soul/agent/src/mind/codex-session.mjs#L1205)
- **SoulのCodexはデスクトップと別に選ばれる。** SDKは0.169.1固定で、通常は同梱バイナリを使ってChatGPTログインのApp Serverを起動する。頭の選択肢はレジストリにあり、`codex-62-astra`は`gpt-6.2-astra`を`low`で選ぶ。6.3の項目はない。利用者の設定にあるMCPサーバーはセッションで無効化する設計のため、デスクトップで利用できる動画ツールをSoulの既存ターンが使えるかは別途確認が要る。 [依存の固定](../../../apps/soul/agent/package.json#L14)・[頭の選択](../../../apps/soul/agent/src/mind/brains.mjs#L105)・[実行ファイルの選択](../../../apps/soul/agent/src/mind/codex-session.mjs#L693)・[MCPとログインの設定](../../../apps/soul/agent/src/mind/codex-session.mjs#L1089)
- **OCRは発火の撮影とは別の経路。** 配信でゲーム台詞OCRを有効にすると、同じ視覚ターゲットの窓を既定1秒間隔で別撮影し、OCRと追跡で確定した文字を`addGameScreen`で会話バッファへ積む。動画が改善しそうなのは動作や場面の変化で、小さい台詞を拾う仕事にはこの既存経路がある。画面を見て発話の要否そのものを決める課題は、発話が決まった後の入力拡張とは別に[反応すべきかの判定](../decisions/reaction-trigger/_map.md)で扱える。 [OCRの結線](../../../apps/soul/agent/src/cockpit/cockpit-server.mjs#L1056)・[OCRの撮影と確定](../../../apps/soul/agent/src/eyes/game-dialogue-ocr-scheduler.mjs#L5)・[ゲーム画面ログ](../../../apps/soul/agent/src/ears/transcript-buffer.mjs#L235)

## 手元での確認

- Soul同梱のCLIは0.169.1、デスクトップ同梱は0.177.1。加えて、調査時のnpm最新版 `@openai/codex-sdk@0.177.3` を一時フォルダに導入し、依存するCLIが0.177.3であることを実行して確認した。配信用の依存は変更していない。
- 3版で `app-server generate-json-schema --experimental --out <temp>` を実行した。`v2/TurnStartParams.json` の `input` は `UserInput` 配列で、許容型はどの版も `text`、`image`、`localImage`、`audio`、`localAudio`、`skill`、`mention`。`video`／`localVideo` は見つからなかった。デスクトップの添付機能の内部経路は未確認。Soulでは[起動引数](../../../apps/soul/agent/src/mind/codex-session.mjs#L132)でプラグインとアプリも無効化しており、このチャットで使えるツールが自動的に加わる前提は置けない。
- この調査に使ったCodexチャットには別のVideo Understandingツールがある。`video_view`の仕様はMP4／WebMの区間・fps・解像度と、フレーム／音声の指定に対応。親セッションの合成出力テストでは赤地の白い「1」から青地の白い「2」への順序を確認し、音声ブロックも返った。初回調査ではツールの合成出力までを確認した。

**同日追試**　[CLI・App Server・Soul で動画のパスを渡した結果](../experiments/codex-video-path-probe-2026-12.md)。0.177.3 で動画理解アプリを個別に有効にすると、Soul の会話セッションで合成 MP4 を読めた。以下の候補には、この経路も含める。

## 比較する候補と仮説

| 候補 | 比較で見たいこと |
|---|---|
| 現行の静止画1枚 | 最新状態と細部を読む基準。直前に消えたイベントや移動方向は、最終フレームに手がかりが残るかに依存する。 |
| 時刻付きの静止画を数枚 | 発火前の短いフレーム列をローカルに保持し、同じ対象窓の画像を古い順に添える。既存の画像入力・会話の経路で検討できる。枚数・解像度に応じて処理と履歴が増え、サンプリングの間の短い動きは抜け得る。 |
| 区間限定の動画理解 | 発火前のクリップを切り出し、6.3のResponses `video_read`等で読む。早い動きや区間の見直しが会話に役立つ可能性がある。動画の受け口に加え、クリップ準備・アップロードまたは読み出し・再読の時間と使用量を測る必要がある。会話経路をResponsesへ移す場合は、既存のスレッド継続・発話ストリーミング・使用枠への影響も別途検証する。 |

比較の出発点は同じゲーム窓の同じ場面で、**Aは発火境界の最新1枚、Bはその1枚を含む直前2秒の3枚、Cは同じ2秒の無音クリップ**。2秒・3枚は試験値。発話決定後に録り始めると直前の出来事を失うため、事前に保持したフレームだけで組み立てる。窓を切り替えた前後の映像や、選択外のディスプレイ・チャット・通知を送らないことを再現素材でも確認する。OBS等を対象窓に選ぶときは、その窓に表示される合成全体が撮影範囲になる点も確認する。

1. まず録画の同じ箇所からA/Bを作り、同一モデル・同一テキスト・同一OCRで比較する。静止状態、移動方向、短く現れて消える演出、画面切り替え、小さい台詞を含める。Cが使える試験経路が用意できたら、6.3を共通にしてA/B/Cを比較し、モデル変更と素材変更の効果が混ざらないようにする。
2. 同じ箇所で、出来事の正答・順序・誤認、実際の相方としての反応の自然さを採点する。配信に近い試験では会話の間に収まるかを見るため、発火から最初の声までの中央値・上位側と失敗率を記録し、撮影・素材準備・最初の文字・最初の文・TTSの区間を追う。現行の操縦席しきい値は合計4秒超／6秒超で、比較の目安になる。 [既存の遅延計測](../../../apps/soul/agent/src/mind/fire-latency.mjs#L3)
3. 長い配信を模した同一スレッドで、ターン入力と文脈の増加、圧縮の頻度、映像失敗時の静止画・テキストへの復帰を観察する。素材の長さ、解像度、再読数、APIのメディア使用量またはCodex使用量を一緒に残す。以前の調査で画像の文脈残留が課題になっており、短い素材でも毎ターン重なる場合の測定が要る。 [既存の文脈増加調査](context-growth-2026-10.md)

## 未確認

- 現行Soulと同じChatGPTログイン・App Server経路で、6.3の静止画ターン、デルタ、既存スレッド継続が成立するか。
- デスクトップの動画添付の内部経路と、App Server で動画を直接添付できる入力型の今後の提供。パスから動画理解アプリを使う場合も、素材の寿命やアクセス範囲は実際の配信環境で確認が要る。
- ゲーム窓ごとの捕捉鮮度、取り込み負荷、隠れ・最小化・対象変更時の動作、画面差し替えの安全性。何枚・何秒までなら動きの理解が良くなり、発話の間が保てるかは未測定。
