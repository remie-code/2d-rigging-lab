# Wave 4　WGC への移行、配布と継続試験

2026-12-20。独立実機レビュー第1巡で合格。[独立レビュー](../../reviews/soul-wgc/wave-4.md)・[4 Wave 計画](../../orchestration/soul-wgc-wave-plan.md)・[合意した挙動](../../../architecture/window-capture.md)・[本人確認の手順](verification.md)

`codex/soul-wgc`、起点 `d536441f`。Gnome A が実装・配布手順・測定、Review-Sylph が独立検証、Orch-Sylph が進行と証拠の集約を担当した。

## 変更した経路

- 既存の常駐 PrintWindow 取得処理とその専用試験、旧方式専用の診断処理を撤去した。[単発の窓取得](../../../../../apps/soul/agent/src/eyes/window-capture.mjs)にも WGC を使う。会話本体は [Wave 3 の共通セッション](wave-3.md)を使う。取得に失敗したとき、ほかの窓やデスクトップを代わりに撮らない。
- 窓の列挙と所有元の識別、画像中の文字認識や窓音の取得は既存の用途で PowerShell を使う。画像取得の処理とは区別する。旧方式との速度比較は [Wave 1 の記録](wave-1.md)を参照する。

## 継続試験の条件

[試験スクリプト](../../../../../apps/soul/agent/scripts/wgc/soak.mjs)と[カウンター計測](../../../../../apps/soul/agent/scripts/wgc/metrics.ps1)を使用。Windows 11 x64、RTX 4070 SUPER、論理 CPU 16 個、通常権限（Medium）。WGC 実行ファイル SHA-256 先頭 `9A1729B6EF822968`。実行中に別の実機試験、ビルド、テストを重ねない。

```powershell
node apps/soul/agent/scripts/wgc/soak.mjs 900
```

1280×720 の制御用合成窓を前半 450 秒は静止、後半 450 秒は赤と緑に 500 ms ごとに切り替える。3枚・500 ms の履歴を用い、試験側から実際の履歴の定期取得処理を決めた時刻に呼び出す。OCR 用の画像を 1 秒ごとに要求し、発話用の画像は 500 ms ずらして 5 秒ごとに要求する。これらはそれぞれ履歴の取得と重なる。時刻を固定するため、後半の OCR 用は常に緑、発話用は常に赤になる。JPEG 中央の対応する色成分と撮影時刻、発話に渡すフレーム時刻の重複の有無を検査する。背景の履歴全ての画素は検査対象に含めていない。

遅延は画像要求から Node での受領まで。文字認識本体、推論、音声合成、発声までの時間は含まない。CPU・GPU・メモリは取得プロセス単体。GPU 利用率は各標本で最も負荷が高かったエンジンを使う。DWM や OBS を合わせた配信全体の負荷、長時間の実際のゲーム配信、高フレームレートの動きは別の確認項目である。

## 15分の結果

日本時間 14:31:14 から 14:46:14 にかけて取得し、カウンターの回収後 14:46:19 に終了した。起動確認の後、同じヘルパー（PID 22500）が計 1,800 要求に応答した。失敗は0件。下表は実装担当による実測で、単位は ms。中央値・95%点・最大値の順に示す。

| 条件 | 発話用画像 90件 | OCR 用画像 450件 | 異なる撮影時刻 | 再オープン | 受信時の最大経過 | 予定時刻からの最大遅れ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 静止 450秒 | 113／117／147 | 118／123／151 | 46 | 45 | 9,996 | 16 |
| 500 ms ごとに色を変更 450秒 | 35／39／52 | 40／44／56 | 900 | 0 | 20 | 31 |

静止中の発話90件は全て1枚だった。色変更中の発話は89件が3枚、1件が2枚だった。各発話の画像には同一撮影時刻の重複がなかった。静止と更新通知が止まった障害を完全には区別できないため、後者でも直前のフレームが最長10秒有効と扱われる可能性がある。最小化・対象消失・プロセス終了の通知があれば、その時点で失効する。

計測区間は 905,380 ms、取得プロセスの CPU 時間は 16,796.88 ms（全論理 CPU に対して 0.116%）。ワーキングセットは最大 55.20 MiB、終了前 52 MiB。GPU の標本は 180 件でカウンターエラーなし。最繁忙エンジンの平均は 0.0467%、最大は 0.0605%。ハンドル数は最初 434、中間 434、最後 424、最大 440。終了コードは 0 で、停止後は同じ PID が存在しないことを確認した。

| 取得プロセスのメモリ | 最初 | 静止区間末付近 | 最後 | 最大 |
| --- | ---: | ---: | ---: | ---: |
| DXGI ローカル | 11.375 MiB | 11.375 MiB | 15.125 MiB | 15.125 MiB |
| DXGI 非ローカル | 4.363 MiB | 4.113 MiB | 4.113 MiB | 4.379 MiB |
| Windows 専用カウンター | 20.75 MiB | 189.50 MiB | 189.50 MiB | 189.50 MiB |
| Windows 共有カウンター | 4.379 MiB | 4.113 MiB | 4.113 MiB | 4.379 MiB |

DXGI は初回・各区間末、Windows のカウンターは5秒ごとの標本の先頭・中央・末尾を示す。静止区間では Windows の専用カウンターだけが大きく増え、色変更区間では増加が止まった。[Wave 2 のカウンターの差](wave-2.md#静止窓と-gpu-の調査)も参照。15分の観測とプロセスの終了確認だけでは、実配信中の長時間の資源消費、停止後のシステム全体の GPU メモリ回復、リークの有無を断定できない。

## 配布と再確認

[運用手順](../../../../../apps/soul/README.md)・[ビルドと配置](../../../../../apps/soul/agent/native/wgc/README.md)・[隔離配置の試験](../../../../../apps/soul/agent/scripts/wgc/check-package.mjs)

```powershell
node apps/soul/agent/scripts/wgc/check-package.mjs
node apps/soul/agent/scripts/wgc/check.mjs
node apps/soul/agent/scripts/wgc/bench.mjs
```

- 同じ Windows ホストの空の一時フォルダーに単体試験用のファイルと実行ファイルを配置した。元の実行ファイルと SHA-256 が一致した。仮のユーザーフォルダーを使い、実行環境の PATH は Node と Windows のプログラムに限定した。既存の利用者の設定、ロール、記憶、鍵は含めていない。
- 640×360 の赤い合成窓と、文字を描いた合成窓を識別して撮影した。必要なサーバーモジュールと SDK を加え、Cockpit の CLI が `--help` を表示して終了すること、実 WGC と模擬の配信・Discord との結合試験 1/1 件の成功を確認した。1024×576 の JPEG が赤から緑に変わり、模擬 VC でも緑を確認した。別 PC での互換性や外部サービスと接続した本番起動は試していない。
- 単独試験と合成窓の短いベンチマークも成功した。WGC の初回 349 ms、以降 500 ms ごとの10回で 111.9～116.7 ms、失敗0件。CPU は全論理 CPU 換算 0.055%、最繁忙 GPU エンジンの平均は 0.0533%。Windows 専用カウンターは5標本で 17 MiB だった。
- Review-Sylph は最終版の単発取得でも白銀の城を確認した。通常権限で、前後に末尾空白2字のタイトルの一意性、実行ファイル名、PID、HWND、開始時刻を照合した。1024×576 の画像で設定画面の言語、画質、モードを判読できた。実ゲームの操作や画像ファイルの保存は行っていない。

旧動作の確認用スクリプトも見直した。画像対象が未指定のまま先頭の窓を送らない。文字を描く試験では自分で作った合成窓を指定し、既存のメモ帳を探して終了する処理を外した。実サービスを呼ぶ観測スクリプトの本番動作は試験対象外とした。

## Soul agent 全体回帰

標準の並列実行は `apps/soul/agent` で `node --test --test-reporter=spec --test-reporter-destination=<作業ツリーの絶対パス>\tmp\wgc-regression.log` を実行した。専用ツリーの `tmp/wgc-unit` を TEMP と TMP に使った。161.75秒で全 2,763 件のうち 2,756 件成功、2件失敗、2件時間切れ、3件スキップ。以下の個別再試験で未成功の7件が全て成功したことを確認した。重複を除き 2,763 件全てが少なくとも一度成功した。実 WGC の結合試験は別枠である。

| 標準実行での残件 | 条件と結果 |
| --- | --- |
| CLI 起動と PDF 描画の時間切れ | 並列数1で対象ファイル 11/11 件成功。隔離した通常の CLI でサーバーを起動し、EOF で閉じる試験を含む |
| 発話記録のハードリンク作成が `EPERM` | 自動承認審査後、Windows の通常権限・専用の一時フォルダーで対象2件成功 |
| 通知用ブラウザーの未指定 | 自動承認審査後、隔離 Chromium を指定して 1/1 件成功 |
| Zipformer の文字辞書と Silero VAD モデルの未配置 | 既存の配布ファイル `tokens.txt` と `silero_vad.onnx` だけを Git 除外領域に配置してハッシュ照合。合成 PCM 使用、対象ファイル 19/19 件成功、スキップ0件 |

再試験は作業ツリーのルートから以下の順に行った。TEMP と TMP は実行ごとに `tmp/wgc-retest`、`tmp/wgc-link-retest`、`tmp/wgc-browser`、`tmp/wgc-model-retest` とした。ブラウザー試験の `PLAYWRIGHT_BROWSERS_PATH` は既存の Chromium 1223 があるフォルダーを指定した。

```powershell
node --test --test-concurrency=1 apps/soul/agent/scripts/cockpit-startup.test.mjs apps/soul/agent/src/discord/discord-chat-materials.test.mjs
node --test --test-concurrency=1 --test-name-pattern="^sentence records retain|^sentence recorder publishes" apps/soul/agent/src/mind/speech-sentence-motion.test.mjs apps/soul/agent/src/mind/speech-sentence-playback.test.mjs
$env:COCKPIT_TEST_BROWSER = node -p "require('./apps/editor/node_modules/playwright').chromium.executablePath()"
node --test apps/soul/agent/scripts/cockpit-settings-notifications-browser.test.mjs
node --test --test-concurrency=1 apps/soul/agent/src/ears/silero-vad.test.mjs apps/soul/agent/src/ears/local-stt/local-stt-engines.test.mjs
```

Review-Sylph が関連 Node 試験 247/247 件、仮の配置先での起動確認・実 WGC 結合、30秒の追加取得 60/60 件を独立して確認した。追加取得での最大経過は静止 9,954 ms、変化中 16 ms。カウンター6件にエラーはなく、取得停止後のプロセスと試験用一時フォルダーの残存はなかった。実ゲームの長時間配信、他ゲーム、全画面、撮影枠、OBS、実 VC、発声までの遅延と別 PC の動作は未確認。元環境の別ブランチ、既存の設定・ロール・記憶・鍵、稼働中の Cockpit は変更していない。
