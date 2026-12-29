# W4 負荷試験専用の実時間再生

W2 の全件比較用 CLI や配布版とは別の検証用実行ファイル。録画済みの RGB を一定の時刻に供給し、W3 と同じ最新一件の受け渡し、推論間隔、DirectML、観測安定化、出力と親監視を使う。実カメラの生成・列挙、Media Foundation のキャプチャコード、UDP は含まない。

## ビルド

[W0 の準備](../../experiments/hand-tracking-native/README.md) で確認した ORT と DirectML のヘッダー、ライブラリ、DLL を既存の外部専用フォルダー A から参照する。Visual Studio 2022 Build Tools と Python 3.11 を使い、専用 worktree 直下から `./apps/hand-tracking-native/verify-replay.ps1` を実行する。

- 本人所有で本人・管理者・SYSTEM だけがアクセスできる A と A/w4 を確認し、A/w4 に生成物を置く。既存の製品バイナリは更新しない。W5 の診断イベント無効化後は、W4 の成果物を保持するため、製品ビルド先 A/w5 の作成後に `-ReleaseRecheck` を付けて A/w5/build/w4 で再検査する。
- rtmw.cpp を LF に統一して SHA-256 を照合する。同期の session.Run と復号が並ぶ境界が一箇所であることを検査し、Run の前後に QPC の読み取りを挿入する。置換後の出現数と元に戻した内容の一致を検査する。この変更と計測用の宣言を加えたコピー rtmw-timed.cpp は外部のビルド用のみ。元の実装を更新した場合は内容と計測箇所を再レビューする。
- 合成試験には別リンクの replay-test.exe を使い、推論を遅い固定応答に置き換える。入力の順序・切れ、ループ時刻、フレーム飛ばし、集計、既存ファイルの保護を検査する。実際の rtmw-replay.exe には機器一覧・実機 ID 拒否・依存 DLL の検査だけを行う。GPU での実推論は D の負荷試験が担当する。

## D の実行条件

D が新規に作成して本人・管理者・SYSTEM のみに制限した `C:/workspace/remie/private/hand-tracking/product/D/<32桁の16進数>/` 配下を使う。各ファイルは絶対パスで指定する。再生子は D の試行領域と合成試験用の A/w4 または A/w5/build/w4 に場所を制限する。D 側の ACL 作成・確認を前提とする。個人の素材・試行 ID・測定結果をリポジトリに記録しない。

- A/w4/rtmw-replay.exe と同階層の DLL を検証専用複製へ配置する。製品として配布せず、重みは本人保有の外部モデルを指定する。実験用の複製だけで必要に応じて実行ファイル名を変更する。
- `--list` は id が replay、name が Replay の仮想機器 1 件だけを返す。`--camera replay <generation> <model>` は W3 と同じ親パイプを要求する。stdin EOF で停止。stdout は v1 JSONL。通常の負荷試験ではプレビューを有効化しない。
- `HAND_REPLAY_RGB` は [W1 形式](README.md) の連続した RGB24 フレーム。seq は 1 から連番、t_us は 0 から厳密増加、寸法は固定。ループ周期は最終時刻と最終フレーム間隔の和。単一フレームなら 33334 µs。ループで推定履歴や出力連番をリセットしない。
- `HAND_REPLAY_ORIGIN` は先頭フレームを投入する基準 QPC の絶対 µs を ASCII 1 行で書き、すぐ閉じる新規ファイル。各 captureUs は基準時刻に経過周期と元の t_us を足した予定時刻。スケジューリングやファイル読み出しの遅れは ageUs に反映される。実カメラ内部遅延や RGB32 からの色変換は測れない。
- `HAND_REPLAY_STATS` を指定すると、停止処理で新規 JSON を書く。origin と stats は既存ファイルを上書きできない。異常終了や強制終了で集計が欠けた試行は採用しない。

集計は開始から停止までの完了推論を対象とし、予熱分を除外しない。published は投入件数、inferred は出力直前の停止分も含む完了件数、skipped はその差（待機中に上書きされた分と停止時の未処理分）。preprocess は estimate の開始から同期 Run の直前、inference は Run の開始から完了まで、postprocess はそこから SimCC 復号と安定化を終えた estimate の戻りまで。各段階の meanUs は算術平均、p95Us は昇順で件数の 95% を切り上げた順位の値。完了件数 0 なら各段階は null。JSON 化、IPC、描画、表示通知は含めない。
