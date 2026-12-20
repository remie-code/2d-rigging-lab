# Wave 4　WGC 完全移行と運用の独立レビュー

**判定　合格（2026-12-20、独立実機レビュー第1巡）**　旧撮影経路の撤去、最終版の白銀の城の画像、隔離した配布先からの模擬配信・Discord への到達、停止時のプロセス解放を確認した。今回の実装に要修正の差分はない。実配信での負荷や撮影枠の確認と、本番切り替えの判断は残る。

対象は `codex/soul-wgc` の起点 `d536441f` 上の変更。Review-Sylph が [Wave 4 の計画](../../orchestration/soul-wgc-wave-plan.md)、[合意した挙動](../../../architecture/window-capture.md)、[一次測定](../../waves/soul-wgc/wave-4.md)、[運用手順](../../waves/soul-wgc/verification.md) と実装を照合した。Gnome A が実装と一次試験を担当した。

実行ファイルの SHA-256 は `9A1729B6EF822968438C84200D62E6EE4A7BCA0CDC5761C388E45E8A2F50CACC`。以下は SHA-256 の先頭16桁。

| 対象 | 版 |
| --- | --- |
| [WGC 本体](../../../../../apps/soul/agent/native/wgc/wgc.cpp) | `6CA39E7F2FC31845` |
| [単発取得](../../../../../apps/soul/agent/src/eyes/window-capture.mjs) | `8E50676F3B903A7F` |
| [隔離配置](../../../../../apps/soul/agent/scripts/wgc/check-package.mjs) | `D7F001FEAD8FA78D` |
| [連続取得](../../../../../apps/soul/agent/scripts/wgc/soak.mjs) | `B073D1C87BE8A7CA` |
| [計測](../../../../../apps/soul/agent/scripts/wgc/metrics.ps1) | `3DDCC9CF49E55E46` |

## 旧経路と先行指摘

- Agent の `src`、`scripts`、`native/wgc` で PrintWindow・旧常駐処理・旧専用ログ・デスクトップの代替撮影を検索した。ネイティブの `GetDesktopWindow()` は撮影対象からの除外に使う。PowerShell は窓の列挙・識別、文字認識、音声、試験用処理等に引き続き使う。
- [場の接続](../../../../../apps/soul/agent/src/cockpit/venue/window-capture.mjs) は発話、履歴、OCR で同じ取得処理を使う。切断中の Discord 手動要求は専用セッションを終了時に閉じる。独立した単発要求も同じ WGC 経路を使い、識別子と世代を確認し、停止完了を待つ。旧名の耳の開始・停止フックは互換用で、旧方式の撮影は開始しない。
- 指摘したタイトル未指定での意図しない撮影と、既存メモ帳への干渉を静的に再確認した。[画像スパイク](../../../../../apps/soul/agent/scripts/spike-codex-terra.mjs) は未指定・空白時に撮影を行わない。[視覚](../../../../../apps/soul/agent/scripts/observe-vision.mjs) と [会話](../../../../../apps/soul/agent/scripts/observe-conversation.mjs) の観測は自前の合成窓に固定する。明示した画像スパイクと両観測には実 SDK が関わるため実送信は行っていない。

## 白銀の城の最終版での目視

通常権限（Medium、S-1-16-8192）で、`SilverPalace` の末尾に半角空白2字を付けて一意に解決した。撮影の前後にプロセス名 `SilverPalaceClient-Win64-Shipping`、メイン窓名の完全一致、PID、HWND、プロセス開始時刻を確認した。固定した対象の `captureWindow` が返す識別子も一致。1024×576 の1枚で設定、テキスト言語、画質選択、クラシックモード、完了の表示を読めた。ゲームの操作、画像のファイル保存、外部サービスへの送信は行っていない。

## 独立試験

専用作業ツリーのルートで次の順に実行した。実機試験は通常権限で直列に行い、実サービスや稼働中の Cockpit を試験には使っていない。

```powershell
node apps/soul/agent/scripts/wgc/check-package.mjs
node apps/soul/agent/scripts/wgc/soak.mjs 30
node --test --test-concurrency=2 apps/soul/agent/src/eyes/*.test.mjs apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs apps/soul/agent/src/cockpit/venue/window-audio.test.mjs apps/soul/agent/src/window-audio/window-audio-capture.test.mjs apps/soul/agent/scripts/spike-codex-terra.test.mjs apps/soul/agent/src/mind/fire-orchestrator.test.mjs
```

- 空の一時ディレクトリに配置した実行ファイルの SHA-256 が一致。単発撮影は赤の640×360、文字を描いた別の合成窓は2画素おきの検査で文字相当の暗い点が649個。Cockpit の `--help` と [実 WGC 結合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server-discord-i.test.mjs) も成功（1/1）。OCR 入力は1280×720、模擬推論の入力と送信ログは1024×576 の赤、復帰後の緑、模擬 Discord の緑が一致した。終了後に増えた試験ディレクトリと残存ヘルパーはいずれも0件。
- 関連 Node 試験は247/247件、スキップなし。単発取得、通信、対象の切替、履歴、OCR、音声の固定先、発話、配信・Discord の結合、タイトル未指定時の画像スパイクの停止を含む。
- 30秒の連続取得は同一 PID で60/60件成功。各区間は15秒、履歴500 ms、OCR 用1秒、発話用5秒の条件。発話用と OCR 用の要求は500 ms ずらしており、それぞれ履歴と重なる。表の時間は JPEG を Node が受け取るまでの中央値／最大値。

| 合成窓 | 発話用3件 | OCR 用15件 | 異なる撮影時刻／再オープン | 最大経過 |
| --- | ---: | ---: | ---: | ---: |
| 静止 | 115／118 ms | 120／122 ms | 3／2 | 9,954 ms |
| 500 ms ごとに赤・緑 | 37／37 ms | 41／57 ms | 30／0 | 16 ms |

静止時の発話3件は各1枚、色変更中は2枚が1件、3枚が2件で、撮影時刻の重複なし。ヘルパーの CPU は16論理 CPU 換算で0.126%。GPU は6標本、カウンターエラーなし、最繁忙エンジンの平均0.0450%。DXGI ローカルは初回11.375 MiB、静止区間末11.375 MiB、変更区間末15.125 MiB。Windows 専用カウンターは最初20.75 MiB、中央・最後28.25 MiB、ハンドル数はいずれも434。終了コード0、停止後の PID 照会で `ESRCH`、残存ヘルパー0件。

## 全体回帰の確認

実装担当の標準並列回帰のログ `tmp/wgc-regression.log` は2,763件中2,756件成功、失敗2件、時間切れによる取消2件、スキップ3件。CLI は20秒、Windows PDF は10秒の上限に達し、記録処理の2件はハードリンク作成時の権限エラーだった。再試験には実装担当の結果を採用した。

- CLI・PDF は低並列で11/11件、ハードリンクの2件は通常権限で2/2件成功。
- ブラウザー未指定で省略された試験は隔離した Chromium を指定して1/1件成功。Silero と Zipformer の配布ファイルが必要な2件は配置後の関連試験19/19件に含まれ、スキップなし。

標準対象の全件で少なくとも一度の成功を確認した。再試験には初回と重複する項目があり、標準並列の一括実行では上記の制約が残った。

## 一次証拠と判定範囲

- 同じ実行ファイルでの15分測定は実装担当の記録を採用した。合成窓の1,800/1,800件成功、GPU 180標本、エラーなし、終了コード0と PID 消滅の検査を測定コードと照合した。各要求で返る代表画像の中央の色成分と時刻を検査する。履歴全画素、実 OCR、推論、読み上げを通した遅延までは検査しない。静止中に Windows 専用カウンターが20.75から189.50 MiB に増えたため、DXGI 値や終了時の PID 消滅だけで長時間の安定性やシステム全体の GPU メモリ解放は断定できない。
- [Wave 1](wave-1.md) の旧方式との比較は当時の版に限定した。[Wave 2](wave-2.md) の第2巡では最終版の静止・急な色変更・最小化復帰・同名窓・再生成・同時要求を確認済み。更新通知だけが止まった障害では最長約10秒、直前のフレームを静止画と扱い得る。[Wave 3](wave-3.md) では6状態と送信ログを隔離したブラウザー3寸法で確認し、Discord の設定取得中・失敗と明示的な解除を区別する修正も再検証した。
- [配布手順](../../../../../apps/soul/agent/native/wgc/README.md) の試験は同一 Windows ホストでの再配置まで。上位の `node_modules` やリンクを通じた依存の参照までは遮断しない。別 PC での動作や全依存の自己完結は未確認。[起動先の案内](../../waves/soul-wgc/verification.md) は隔離試験と実アプリの起動を分け、起動時の設定・記憶への書き込みや外部認証、共有リンクの注意点を記している。
- 他ゲーム、全画面や高フレームレートの実プレイ、撮影枠の見え方、OBS の映り込み、実際の配信負荷と発話までの待ち時間、実 VC・音声機器は保留。元の作業ツリーへの統合、本番への配置や再起動は行っていない。
