# 長期的直観 D6 の実装計画

2026-12-29　experiment/chappy-long-term-intuition。[合意](../../cognition/long-term-intuition-live.md)・[比較実験](../../experiments/long-term-intuition-windows.md)・[既存6 Wave](long-term-intuition-live-wave-plan.md)。Planning Gate は Plan directly。事実・判断の不確実性は低、誤った変更の影響は中。負荷と再生差を測定する。

## 境界と担当

apps/soul 内。既存の未コミット作業、Player、日記、設定、稼働中の場を保護する。今回分を区別しコミット・配信停止はしない。個人の会話、日記、索引、モデル、比較HTMLはローカルのGit管理外。外部送信なし。
Undineが各波の合否を管理し、全階層同一モデル High。各Orch-Sylph配下にGnomeと独立Review-Sylph。異なるソースと評価基盤を並行し、担当を再利用。GPUと負荷測定は直列。wait_agentで全員の完了を待ち、修正は同じ担当、上限5回。証跡は implementation/{waves,reviews}/long-term-intuition-d6/wave-N-{a,b,c}.md。簡潔にコマンド・結果・差分・制約を記録。
- A 日記と照合。agent/src/long-term-intuition のPython、diary-index.mjs、対応テスト。文位置・候補ID・出典とBとの受け渡し仕様を所有。
- B 観測と慣れ。matcher.mjs、周辺の発生制御と対応テスト。Aの候補仕様を使用。
- C 比較と統合。experiments/long-term-intuition の追試コード、製品設定・Cockpit・統合試験。個別設定以外のUI追加なし。共有ファイルは事前調整。

## Wave と合格条件

1. Aは単文を含めたD6の件数、素朴な展開と共有、初回・定常・更新の負荷を実測し仕様をB/Cに共有。Bは8発言と慣れの境界試験を設計。Cは既存再生の基準を固定。製品変更前に成立性と契約を確認。
2. Aは1文段落も含む同じ日記ファイル内の連続6文を1文刻みで索引化。6文未満は除外。重複ベクトル共有、現行の原文検証、日付と正確な出典、既存日記の自動再構築・更新。Bは120秒未満の直近8発言、8未満見送り、処理失効30秒維持。重複文位置数/6 × 0.75 × 経過による減衰（半減期30秒）の最大を採用。別ファイルや改訂混同を防ぐ。10秒間隔・自己反応抑制を維持。Cは比較と表示の実装。各担当が境界と回帰を試験。
3. Cが12/26共通1,726地点で単文段落有無×慣れ共有有無を比較しHTML化。8発言・0.70。既存265→182は再現比較用。時系列、重複、増減例、元の5発言の独立判定と複数の自然な前置き付き8発言を確認。Aは製品性能と待ち、Bは慣れ・発生差を検証。直接例がどの前置きでも反応しない、関連経験が極端に抑制される、通常会話に響く負荷がある場合はW4前に相談。数合わせ・自動調整なし。
4. Cが配信・Discordの既定0.70と保存値尊重、診断・統合・実機確認準備を担当。Aは実索引、Bは通常会話・視覚・無言検索との共存と長時間回帰。実機反映と本人確認は区別する。

## 進捗

Wave 1 着手。

Wave 1 [A](../waves/long-term-intuition-d6/wave-1-a.md)・[審査](../reviews/long-term-intuition-d6/wave-1-a.md)、[B](../waves/long-term-intuition-d6/wave-1-b.md)・[審査](../reviews/long-term-intuition-d6/wave-1-b.md)、[C](../waves/long-term-intuition-d6/wave-1-c.md)・[審査](../reviews/long-term-intuition-d6/wave-1-c.md)。全担当合格。共有方式を採用し、Wave 2開始。

Wave 2 [A](../waves/long-term-intuition-d6/wave-2-a.md)・[審査](../reviews/long-term-intuition-d6/wave-2-a.md)、[B](../waves/long-term-intuition-d6/wave-2-b.md)・[審査](../reviews/long-term-intuition-d6/wave-2-b.md)、[C](../waves/long-term-intuition-d6/wave-2-c.md)・[審査](../reviews/long-term-intuition-d6/wave-2-c.md)。全担当合格。日記・観測・比較画面を実装しWave 3へ。

Wave 3 [A](../waves/long-term-intuition-d6/wave-3-a.md)・[審査](../reviews/long-term-intuition-d6/wave-3-a.md)、[B](../waves/long-term-intuition-d6/wave-3-b.md)・[審査](../reviews/long-term-intuition-d6/wave-3-b.md)、[C](../waves/long-term-intuition-d6/wave-3-c.md)・[審査](../reviews/long-term-intuition-d6/wave-3-c.md)。全担当合格。前置き3種中2種で発生、近接重複9→2、隔離計測で失効なし。相談条件には該当せずWave 4へ。

Wave 4 [A](../waves/long-term-intuition-d6/wave-4-a.md)・[審査](../reviews/long-term-intuition-d6/wave-4-a.md)、[B](../waves/long-term-intuition-d6/wave-4-b.md)・[審査](../reviews/long-term-intuition-d6/wave-4-b.md)、[C](../waves/long-term-intuition-d6/wave-4-c.md)・[審査](../reviews/long-term-intuition-d6/wave-4-c.md)。全担当合格。未設定時の既定0.70。次回通常起動・有効な場への接続時に索引を自動更新。実配信と実VCでの確認は未実施。
