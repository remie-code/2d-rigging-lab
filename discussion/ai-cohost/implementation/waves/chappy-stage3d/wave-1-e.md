# W1 E　旧2DとRemie入力の横断回帰

[計画](../../orchestration/chappy-stage3d-wave-plan.md) と W0 の [Player](wave-0-a.md)・[Unity](wave-0-b.md)・[Cockpit](wave-0-c.md)・[資産](wave-0-d.md) に基づく。製品と既存試験は変更せず、次の2件を追加した。

- [旧2Dカタログ](../../../../../apps/runtime-player/src/main/chappy-stage3d-catalog-compatibility.test.ts) は一時スロットに複製した配布JSONから v1 と v2 の意味・組・クリップを独自に展開した。同じ起動時データから `.forTwoD` で全対応、驚き欠落、苦笑欠落の3モデルを作成。44 ID × 3注視先 × 3モデルの396通りで、初回 hello の候補・説明・履歴の範囲、bodyRevision を省略した play の受理と実体、未制作・能力不足の拒否を照合した。全対応時は63組。既存配布試験が採用時のハッシュと再生曲線を別途検査する。入力は合成したパラメータと空の slots。WS 接続後の版更新・失効はこの試験の対象外。
- [Remie入力](../../../../../apps/runtime-player/src/main/chappy-stage3d-tracking-compatibility.test.ts) は保存済みの手入力設定を持つ別々の一時スロットで両ホストを構成。受信機、カメラ、Electron IPC と Unity 送信先を模擬し、追跡の `threeDInput.bind` に顔と手を流した。自律側が受信機・カメラを取得せず、口を操作しても追跡側の顎・頭・鏡像が保たれ、終了後も顔が届いた。接続先の交換で旧顔の保留破棄と手の停止、旧カメラ callback の無効化、新しい顔・手の到達、受信機の再利用を確認した。

## 再実行

リポジトリ直下の PowerShell で9ファイル137件成功、型検査も成功。隔離環境では一時領域でも `fs.linkSync` が `EPERM` となり既存の履歴保存2件が失敗した。ハードリンクを作れる通常環境で同じ対象を再実行した。試験用の設定・履歴は毎回一時領域に作る。

```powershell
pnpm.cmd --dir apps/runtime-player exec vitest run -c vitest.config.ts chappy-stage3d- input-subsystem.test.ts three-d-tracking.test.ts hand-tracking.test.ts stage-three-d.integration.test.ts speech-motion-distribution.test.ts speech-motion-assets.test.ts channel-request-dispatch.test.ts
Push-Location apps/runtime-player
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
Pop-Location
```

## W2 での確認準備（未実施）

1. **模擬**　上の Stage 統合試験では子プロセスと Spout2 が模擬される。W2 で自律対応と旧子を分け、認証・activate、同文の begin/play/end と cancel、母音の和と開度、待機、終了時の解除までを記録する。Soul 側は `apps/soul/agent` で `node --test src/voice/speech-streamer.test.mjs src/mind/speech-sentence-playback.test.mjs src/mind/fire-orchestrator.test.mjs` を使える。各試験の単独成功と実際の会話から描画までの通過を区別する。
2. **実機の隔離**　Unity のビルド・撮影は B と直列に行う。[ビルド条件](../../../../../apps/player-3d/README.md) の Windows x64、D3D11、Spout2 を確認し、開発版は `apps/player-3d/local/build/Stage3D.exe` を使う。[起動例](../../../../../apps/runtime-player/scripts/capture-speech-motion.mjs) の引数 `--role=autonomousHost --profile=chappy-w2 --user-data-dir=<新規絶対パス>` をビルド済みの Runtime Player を起動する Electron に渡す。例の撮影スクリプト自体は旧2D専用。[スロット](../../../../../apps/runtime-player/src/main/runtime-player-main.ts) は指定先の `slots/chappy-w2`。新規ルート内に検証用モデルを登録し、必要な配布資産だけをスロットに複製する。登録済みモデルや通常スロットを上書きしない。
3. **会話と出力**　Cockpit は [設定](../../../../../apps/soul/agent/src/cockpit/cockpit-settings-store.mjs)・roles・memories がソース相対なので、検証用の別配置で `node scripts/cockpit.mjs --port <空きポート>` を使う。[CLI](../../../../../apps/soul/agent/scripts/cockpit.mjs) に従い「準備・設定」で検証先の Channel を指定し、身体あり・ElevenLabs の発話と中断を試す。URL・トークン・私的モデル・録画はリポジトリに残さない。実サービス利用と模擬音声を明記し、外部への配信や VC 参加を伴わずローカルで確認する。UDP・カメラなしで瞬き・口角・揺れを含む描画と閉口を観察し、OBS の検証シーンで同じ送信名・枠・受信映像を確認する。発話世代・文番号・時刻、Unity ログと受信映像を対応づける。単独プレビューと accepted 応答だけでは実機通過としない。

W1 では実プロファイル、Unity、顔・手の実機、実音声、OBS を使用していない。
