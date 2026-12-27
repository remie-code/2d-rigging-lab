# 同じスレッドで振り返り用の作業部屋を開く

2026-12-27 ／ [採用理由](../memory/reflection-and-photo-diary.md) ／ [計画](../implementation/orchestration/reflection-photo-diary-wave-plan.md)

Cockpit同梱のCodex 0.177.3、GPT-6.3 Astra、effort lowで合成資料を使った。独立した一時スレッド内で通常ターンの環境を空にし、手動圧縮後、同一スレッドの次のターンでローカル環境と作業ディレクトリを指定した。承認never、ネットワーク無効、Web・プラグイン・アプリ・外部MCP無効。実験用スクリプトはローカルの tmp/reflection-probe-1227 配下。実配信の履歴、日記は使っていない。

- Desktop用の環境変数を継承した初回はコマンド起動に失敗。Cockpit同様に CODEX_WINDOWS_REGISTERED_CORE を除いた再試行で、通常ターンに読めなかった会話の番号、圧縮前の合言葉、画像の青い丸2個を正しく伝言に残した。
- 自由選択試験では通常ターンで画像を開けず、圧縮後に3枚すべてを開いた。READY、VICTORY、NEXTのどれを選ぶかは指示していない。17枚の手札が並ぶ勝利を選び、添えたい言葉に「じゃあもう一戦！」を挙げた。Windowsで日本語の出力に文字化けがあり、製品での再確認が必要。
- workspace-write は外側のテスト用ファイルの作成を拒否したが、外のダミー文書は読めた。読み取り先と書き込み先を分けるプロファイルはこの環境のWindows unelevated sandboxで開始時に拒否された。作業部屋は読み取りの完全な隔離境界ではない。

この試験は本人の最終保存、Mediumでの動作、数時間分の写真、永続化、後日のRecallを検証していない。実装の合格判定は別途行う。
