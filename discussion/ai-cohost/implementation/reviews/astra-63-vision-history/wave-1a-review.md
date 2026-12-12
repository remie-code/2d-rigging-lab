# Wave 1A の独立レビュー

- 判定は合格。指摘した候補数のテスト名は修正済み。
- 根拠は[実装計画](../../orchestration/astra-63-vision-history-wave-plan.md)、[体験と合意](../../../architecture/vision-history.md)、[事前実験](../../../experiments/codex-video-path-probe-2026-12.md)、[前回のモデル追加](../../waves/chappy-gpt-62-models/completion.md)、[Windows 小タスクの条件](../../waves/windows-codex-launch/completion.md)。

## 設計適合

- Soul の SDK と lockfile は 0.177.3 に固定し、依存する CLI と6種のプラットフォーム別パッケージも同じ版に揃っている。新モデルは `codex-63-astra` として登録され、共通 Codex セッションに `gpt-6.3-astra` と `low` を渡す。Cockpit の表示は GPT-6.3 Astra で、既存8候補の値と順序、ロールの既定値、保存と移行の処理は維持されている。
- Discord CLI の `--model` は共通の `BRAIN_IDS` で検証する。隔離フィクスチャは Astra の指定が場の会話・記憶保存・整理へ渡ることと、場の終了後も既存設定が同じであることを検証した。記憶参照と小タスクも既存の担当モデル解決を使用する。
- Fast の適用判定は引き続き Codex の登録済みモデルを対象とし、`model/list` の対応状況を参照する。共通セッションの起動引数で Apps と plugins は無効。今回の差分に権限設定の変更はなく、小タスクの起動ログでも無効化引数を照合した。

## 製品経路と実機の証跡

- Chrome の隔離 Cockpit で、チャッピーの初期モデル GPT-6.1 Sol と全9候補を確認。GPT-6.3 Astra と既存の GPT-6.2 Sol をそれぞれロール画面で保存し、別プロセスでの再起動後に保存値と画面の選択値を確認した。合成転写と無音 WAV を使い、通常の会話処理と会話欄まで確認した。製品既定で解決した npm の `codex.exe` は 0.177.3。両試行で `thread/start` の応答モデルと会話ターンの `low` を照合し、同一スレッドの `item/completed`、`turn/completed`、画面の返答 `ASTRA-63-426` と `SOL-62-942` を確認した。証跡は `tmp/astra-63-wave1a-cockpit-astra.log` と `tmp/astra-63-wave1a-cockpit-sol.log`。
- Windows 小タスクは `resolveWriterBrainDef` → `runLocalTask` → 場の担当領域 → `createCodexSession` で両モデルを実行した。親の Windows 登録情報は両変数とも残り、子では CORE が除外され FAMILY が親の値と一致した。ターンの設定は `approvalPolicy: never`、`workspaceWrite`、書き込み可能ルートは担当先のみ、ネットワーク禁止、tmp 除外。実際の PowerShell とホスト側の照合で、原本の読み取りと担当先の書き込み・読み戻しが通り、原本と先行担当先への書き込みがアクセス拒否されて内容が維持された。証跡は `tmp/astra-63-wave1a-local-task-new-config.log` と `tmp/astra-63-wave1a-local-task-astra-config.log`。
- 初回の隔離ホームには認証だけを置いていたため、Windows で普段使う `[windows] sandbox = "unelevated"` が欠け、小タスクの実効権限が `readOnly` になった。終了時の記憶保存でもコマンド拒否と delta の比較エラーが出た。隔離設定に同じ Windows 設定を入れた再試験では、Astra の記憶保存が同一モデルの `low` でファイルを操作し、コミット `8c691d0` を作成した。delta の比較エラーは再現しなかった。整理は同じモデルの起動とファイル操作の成功まで照合できた。再試験では観測時間内に整理のターン完了を確認できず、初回の整理は変更なしだった。6.2 Sol の実機で照合したのは終了時の同じモデルの起動まで。記憶参照は実機では発火させていない。証跡は `tmp/astra-63-wave1a-cockpit-config.log` と初回の Cockpit ログ。

## 回帰試験

- 独立再実行は 313/313 成功。モデル定義、Codex セッション、Fast 設定、ロール移行、表示、Cockpit と Discord CLI の8ファイル。後続のテスト名とフィクスチャ変更を含む2ファイルも再度実行し 86/86 成功。いずれも失敗・中断・スキップは0件。
- 最終差分で `npm.cmd test --prefix apps/soul/agent -- --test-concurrency=4` は 2667/2667 成功、失敗・中断・スキップは0件。直前の全体試験で10秒制限に達した Windows PDF レンダラーは、全体の再試験と単独試験で成功した。全体の証跡は `tmp/astra-63-wave1a-full-test-retry.log`。
- 試験用の配信と Discord CLI の隔離フィクスチャを使用した。実 Discord VC への接続と Fast の実機切り替えは未実施。旧バイナリ 0.169.1 の同条件の対照は、モデルが合成コマンドを実行しなかったため比較不能。今回の Windows 合格判定は 0.177.3 の実機で観測した処理結果による。
