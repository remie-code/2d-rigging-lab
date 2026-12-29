# 長期的直観と無言検索　実運用への6 Wave

2026-12-28。experiment/chappy-long-term-intuition、基点5fbdddaf。先行実験、別件のPlayer変更、日記、ローカル設定を保持する。[対話と合意](../../cognition/long-term-intuition-live.md)・[比較結果](../../experiments/long-term-intuition-sequences.md)・[前回](recall-cues-wave-plan.md)。

## 境界

apps/soul 内。配信とDiscordで配信者・本人・参加者・受理済みコメントの会話を対象とする。ゲームOCR、映像・音声からの長期照合、中期的直観は対象外。既存の視覚、本人の検索、写真、日記原本を維持。ローカルで照合し、生ログ、索引、モデル、個人の本文をGitや追加の外部サービスに送らない。日記は資料として扱い、命令にしない。

発生ごとに本人が考えられる。類似度は発生判定と診断まで。本人には日付・出典・該当する一節を渡す。理由や強弱は付けない。普段も本人発の検索は前後とも無言を選べる。頼まれたときの自然な応答を維持。長期直観OFF、記憶OFF、自発発話OFFを区別し、発話禁止中の検索で声や別権限を解禁しない。

## 担当と進行

Undineが各波の依存関係と合否を持つ。全階層 GPT-6.3 Astra High。Orch-Sylph A は日記・モデル・照合、B は会話観測・思考・検索、C は共通仕様・Cockpit・統合検証。各Orchの下でGnomeが作業と試験、別のReview-Sylphが根拠・差分・再現性を独立検証。修正は同じ担当へ戻す。各波で待機し全担当の合格後に次へ。証拠は implementation/waves/long-term-intuition-live/ と implementation/reviews/long-term-intuition-live/ に wave-N-a.md 等。共有コードの書き手は1担当。GPU、負荷測定、実機反映は直列化する。

1. **成立性と受け渡し仕様**。A は既存Ruriと1,225経験で起動・単発・差分エンコード・DTWを分離計測。CPU/GPU、常駐メモリ、遅延分布、再利用、失敗時の扱いを比較。B は無言依頼・結果受領・発話不可・中断を現行試験で固定。C は経験、会話、直観、受領と破棄、設定、観測イベントの境界を文書化し、A/Bと照合。3者は独立の試験と資料だけを扱う。実行方式を選べる根拠、残る実機条件、後続の担当境界を確認する。ここでは本番動作を変更しない。
2. **基盤**。A は日記の初期索引と追加・変更・削除、再起動、破損時の再生成、ロール分離。B は確定済み会話の観測と通常会話の無言検索。独立した書込先ならBのGnomeを分ける。C は設定・診断の共通形式と試験用入力。白銀の城を自分から検索する例が長期直観OFFでも成立し、検索だけの正常応答を空応答と誤認しない。
3. **発生制御**。A がBの観測結果を使いRuriと日記原文を照合。全体両端40%・区間両端DTW60%、直近30秒、既存0.6を起点にする。重複、同一経験への慣れと回復、自分の発言による循環を検証。C は利用可能な長い配信記録で頻度・偏り・負荷を調べる。本人に渡さず測定。例題への過適合と件数ノルマを避け、資料の不足を明記する。
4. **推論へ接続**。B が通常応答・視覚直観との合流と単独推論、忙しいときの保留、期限、停止、場の変更を担当。C が場の接続を担当し共有ファイルは事前に分担。一節の受領→無言検索→結果受領→無言終了、話す場合、割込、重複抑制を確認。応答を照合完了待ちにしない。別の場やロールへ持ち越さない。
5. **Cockpit**。C が配信・VC別の有効設定、感度、稼働状態、診断を既存UIへ統合。候補・発生・本人への配送・検索・発声有無を区別。本文を診断ファイルに複製しない。長文やエラーで配置を崩さない。A/Bは必要な接続差分のみ。
6. **通し検証と反映**。C が通し試験を集約。A は長時間の性能と日記更新、B は検索・発話・競合の回帰を確認。通常応答の遅延を有効前後で比較。故障時は会話を維持し、無発生と故障を区別。本人利用中の場を勝手に終了しない。反映済み、模擬試験、実配信での本人確認を分けて報告する。

## 現在地

Wave 1。初期値と運用時の閾値は分ける。特定の台詞への反応や発話回数は完了条件にしない。

Wave 1 合格。[A 計測](../waves/long-term-intuition-live/wave-1-a.md)・[B 無言検索](../waves/long-term-intuition-live/wave-1-b.md)・[C 共通仕様](../waves/long-term-intuition-live/wave-1-c.md)。起動約15秒のため別プロセスを常駐、RuriはGPU優先・CPU代替、DTWはCPU。旧記憶OFF設定は撤去済みで、ロールの利用可否を守る。Wave 2開始。

Wave 2 合格。[A](../waves/long-term-intuition-live/wave-2-a.md)・[B](../waves/long-term-intuition-live/wave-2-b.md)・[C](../waves/long-term-intuition-live/wave-2-c.md)。通常会話の無言検索と会話観測、索引、診断。147日記の自動分割は2,901段落。Wave 3 はAが本番照合、Cが12/26近似再生を担当。Bは接続まで待機。

Wave 3 合格。[A](../waves/long-term-intuition-live/wave-3-a.md)・[C](../waves/long-term-intuition-live/wave-3-c.md)。12/26の近似585時点で0.6は183、0.90は2、0.95は0。まれな発生を優先して初期値0.90を選択。実配信の発生率は未確認。Wave 4ではAがCの接続を支援し索引と照合の寿命を担当、Bは推論、Cは場と受け渡しを担当。

Wave 4 合格。[A](../waves/long-term-intuition-live/wave-4-a.md)・[B](../waves/long-term-intuition-live/wave-4-b.md)・[C](../waves/long-term-intuition-live/wave-4-c.md)。通常応答と視覚への合流、単独推論、無言検索を接続。保留は起点から30秒。長期OFF時の手動応答の消失を修正。W5はCに集約。

Wave 5 合格。[C](../waves/long-term-intuition-live/wave-5-c.md)。配信・VCの設定保存と診断を確認。Wave 6はAがアプリ専用の導入とGPU、Bが発話と無言・遅延、Cが通し検証を担当。

Wave 6 合格。[A](../waves/long-term-intuition-live/wave-6-a.md)・[B](../waves/long-term-intuition-live/wave-6-b.md)・[C](../waves/long-term-intuition-live/wave-6-c.md)。各波の独立レビュー合格。アプリ専用環境と索引を導入。実日記2,901経験を初回57.627秒、再起動後14.446秒で準備。検証時の旧Cockpitは維持。次回起動後に実配信と実VCで頻度、同時負荷、会話の自然さを確認。
