# Wave 4 B　思い出した写真を本人へ取り次ぐ

[計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [思い出す流れ](../../../memory/recall-flow.md) ／ [写真の保存](wave-3-b.md)

## 日記から写真を探す

`apps/soul/agent/src/cockpit/startup/run-cockpit.mjs` は、頼みを受け付けた時点のロールの記憶の置き場から、フォルダとロール ID を一緒に渡す。`src/mind/recall.mjs` は、ロールが指定されたときに既存の思い出し役に写真の返し方も伝える。読み取り専用の使い捨てセッション、目次からの検索、直近1分の会話、従来の要約の扱いを維持した。

思い出し役は「見つかった」を先頭の独立した行に書き、要約の後ろに、必要な写真を1枚につき1行で添える。次は形式の例。実際は日記の写真の行から小文字の16進数字64桁を含む識別子を写す。

```text
見つかった
この写真を選んだのは、あの勝ち方が面白かったから。
写真: [photo:<64桁>]
```

専用行だけを要約の長さを制限する前に取り出し、順序を保って重複を除く。見つからなかった返事、単なる文章中の ID、画像データ、パス、URL は写真の指定として扱わない。`readDiaryPhoto` が同じロールの記憶のフォルダで Git の HEAD、ファイル、内容と識別子を照合する。欠損や差し替えがあれば該当分を飛ばし、警告は件名だけにする。写真だけが見つかった場合は、確認できた写真があるときに限り短い案内を補う。

## 本人と最後の書き手への受け渡し

`src/mind/recall-desk.mjs` は、通常の要約と確認済みの `recallPhotos` を一緒に待機列に置く。写真の要素は `{ id, bytes }`。即時は `fire({ instruction, cause, recallPhotos })`、保留は `defer(text, recallPhotos)` でAに渡す。写真がない場合、追加の項目や引数はない。忙しい場合の再試行、話題の変化による保留、自発の発火が無効な場合や発火が断られた場合でも、同じ頼みの写真を対応させる。

写真は判定役、進行イベント、最終書き手に渡さない。要約は従来どおり800文字を超えた分を省略し、最後の書き手には制御行を除いた全文を渡す。通常の閉場では受付済みの頼みの文章を記録へ渡し、会話への配送は止める。古い係を破棄した後の結果は次の場に持ち越さない。現在の窓画像との区別と会話への画像入力はAが担当する。

独立レビューで、不正な写真指定が文章として後段へ流れることと、直近の会話中の写真識別子が判定入力に残ることが分かった。角括弧で始まる写真の制御行は不正な指定も含めて取り除き、「写真: 今日はいい天気だった。」のような文章は維持した。組み立てた判定入力全体にも識別子と画像データ URI の除去を適用し、それらが含まれる警告は固定文にした。

## 合成試験

Gnome B が `apps/soul/agent` で実行した。8ファイル155件と Cockpit の該当10件が合格。Recall の2モジュールを指定した型検査、起動処理の構文確認、対象差分の空白検査にも合格した。

```powershell
node --test src/mind/recall-photos.test.mjs src/mind/recall.test.mjs src/mind/recall-desk.test.mjs src/mind/stream-wording-pin.test.mjs src/mind/wording-discord-c.test.mjs src/mind/wording-discord-f.test.mjs src/mind/fire-orchestrator-recall.test.mjs src/cockpit/cockpit-ui-recall.test.mjs
node --test --test-name-pattern='cockpit 思い出し' src/cockpit/cockpit-server.test.mjs
../../../node_modules/.bin/tsc.cmd --noEmit --allowJs --checkJs --skipLibCheck --target esnext --module nodenext --strictNullChecks src/mind/recall.mjs src/mind/recall-desk.mjs
node --check src/cockpit/startup/run-cockpit.mjs
git diff --check -- src/mind/recall.mjs src/mind/recall-desk.mjs src/cockpit/startup/run-cockpit.mjs
```

`src/mind/recall-photos.test.mjs` では、一時フォルダに合成の候補を置き、Wave 3 と同じ保存処理で日記にコミットし、作業部屋を破棄してから本文の ID を使って元のバイト列を取り出した。複数枚、重複、欠損、内容の変更、別ロール、旧日記、長い返答、写真だけの返答、判定待ちでの閉場、係の交代、検索失敗、即時・保留・再試行、情報の混入を検証した。実日記や稼働中の場は使っていない。合成バイト列と模擬の思い出し役による経路の試験であり、別セッションで画像の内容を読み取る実証は Wave 5 で行う。
