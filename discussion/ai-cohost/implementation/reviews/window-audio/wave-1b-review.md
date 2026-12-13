# Wave 1B 独立レビュー

2026-12-13。**合格（Wave 2 接続可）**。[実装計画](../../orchestration/window-audio-wave-plan.md)、[窓音の設計](../../../architecture/window-audio.md)、[事前実験](../../../experiments/window-audio-probe-2026-12.md)、[直接音声の設計](../../../architecture/direct-audio.md)に照らして、履歴、Fire と Codex の配送、既存・追加試験を確認した。

## 適合確認

- 1A からの Unix ms を Node の単調時計へ変換し、Fire の ask の時点を人と窓の共通時間軸に使う。既存の保持設定を両履歴に適用できる。窓だけの入力、VC の複数話者と窓の重なり、途中から始まる窓の時刻、受信したゼロ PCM の保持と欠損の区別を確認した。
- 履歴の確定は取り込んだ連番で管理する。cutoff 前に発生して ask 後に届いたパケットも次回に残る。成功した ask のうち、実際に送ったとの応答があり、世代が有効な音源の履歴だけを確定する。推論失敗では保持範囲内の音声を再試行できる。
- 画像準備中、turn/start 直前、送信後の窓の世代変更を確認した。無効になった窓の履歴と lease を分けて扱い、新しい窓や有効な人の履歴に影響させない。窓の履歴取得失敗、WAV の検証失敗、途中までの書き込み失敗でも人の音声と既存のテキスト・画像は届く。
- 要求モデルと実効モデルの対応可否、実効スレッドの一時性を配送前に確認する。非対応、永続、一時性不明では音声を送らない。一時 WAV は成功・推論失敗・無効化・準備失敗を扱う試験で削除を確認した。
- 新フックを接続すると `llm.audio.input` と `llm.audio.outcome` に `source: people/window` が入り、片側の準備失敗や送信結果を個別に追える。窓の入力イベントに `speakerCount` は無く、`target-missing` と `capture-failed` は空の履歴と区別する。従来フックのみでは ask の `audioClips` と `audioInput`、ログの `source` 無しの契約が維持される。

## 独立再試験

`apps/soul/agent/src/` からの相対パスで以下の7ファイルを `node --test` でまとめて再実行し、**262件合格（追加17件を含む）**。合成 PCM、模擬 App Server、模擬 VC を使用した。`git diff --check` も終了コード 0。

- `ears/direct-audio-history.test.mjs`
- `ears/window-audio-history.test.mjs`
- `mind/codex-session.test.mjs`
- `mind/fire-direct-audio.test.mjs`
- `mind/fire-window-audio.test.mjs`
- `mind/fire-orchestrator.test.mjs`
- `mind/fire-orchestrator-recall.test.mjs`

対象の実形式は、固定の Unix 時刻原点と模擬単調時計で別途確認した。44.1 kHz stereo PCM16 の合成パケットを10 msずつ18,005個投入し、180秒上限および4 msの配送遅れに対応する保持フレーム数、単一の連続区間、保持上限の表示を照合。次に snapshot 後に届いた10 msのパケットが旧 snapshot 確定後も残ること、reset で旧 snapshot が失効することを確認した。追加の常設試験ファイルは作成していない。

## 裁量と未検証範囲

共通時間軸上の最大1 PCMフレームの丸め許容を、設計上の同期精度の範囲と判断した。窓 PCM の配送順は1Aの単一ストリームを前提とし、遅着の確認はその順序を保ったパケットで実施した。Wave 2 では Cockpit からの設定・一時スレッド要求・保持設定・世代の結線、Windows の窓と実 Codex をつないだ長区間のネイティブステレオ配送、実環境での遅延を確認する。
