# Cockpit 準備・設定の再設計 3 Wave

2026-12-13 計画・起動承認。[合意と現行機能](../../architecture/cockpit-settings-redesign.md) を全担当の基準とする。起点は master 50f3fa5e、作業先は codex/cockpit-settings-redesign。既存の debug.log と実設定を触らない。

## 運営と依存

通常オーケストレーション。Undine がゲートと担当境界を管理。Orch-Sylph 以下は GPT-6.3 Astra。各 Orch は実装と試験を Gnome に、別の Review-Sylph に独立レビューを委譲。最大5巡。レビューは合意・差分・検証証跡を照合し、要修正は再検証する。合意変更が必要なら報告。各 Wave 内は並列で、全担当の完了と独立レビュー合格を確認してから次へ進む。本人確認は最後に一度。

担当ごとに `implementation/waves/cockpit-settings-redesign/wave-1a-completion.md` と `implementation/reviews/cockpit-settings-redesign/wave-1a-review.md` の 1a を各番号に替えて記録。触った範囲・引継ぐ契約・実行結果・未確認点を記す。テストの弱体化、巨大ファイルへの積み増しを避ける。既存の静的配信経路も確認。実ブラウザでは隔離した模擬データとローカル接続を使い、現用の場・記憶・認証・外部サービスを使わない。画像等の成果は tmp 配下に置く。

## Wave 1　共通基盤

- **1A** 設定ダイアログ、共通 UI とタブ分離。settings-drawer、共通スタイル、タブの入口、モジュール配信登録と関連回帰テストを所有。旧タブの機能を保って独立編集できる単位に分ける。固定外形、長文、操作列、ドロップダウンの全文確認、フォーカス循環・復帰、折りたたみ、未保存確認を検証。配信と Discord の準備、ロール、運転と記憶、ログが同じ親ファイルを同時編集せず進められる境界を作る。
- **1B** 通知とエラー記録。専用モジュールと専用テストを所有。報告、状態購読、消去・抑制、詳細ジャンプと復帰、サニタイズ済みのコピー情報、既存診断との重複回避を設計・実装。設定を閉じても起動中の調査ができる範囲を確認。自動消去、入力を奪わない表示、反復、秘匿、同時エラーを試験。
- 並列境界は UI 内の `ui/settings/notifications.mjs` を 1B が公開。1A が受け口と配信登録、1B が通知部品とその専用スタイルを所有。依存先を要する実配線は Wave 2。双方は相手の実装を待たず契約を連絡して単独テストする。1A は 2C–F に渡すファイル区分、1B は利用 API を完了記録に明記。

## Wave 2　タブの再構築

- **2C** 配信・Discord の準備。共通の窓・画像・音声、接続、開始と参加、詳細設定と失敗経路。
- **2D** ロール選択と編集、作成・性格の専用画面、声の設定、Codex 共通設定、ロックと失敗経路。
- **2E** 運転と記憶。手動二操作、スイッチ、保存・記録状態と失敗経路。共有する Discord 操作パネルの挙動を維持する。
- **2F** ログと通知の実配線。ログの表示と絞り込み、該当行への移動・詳細・コピー・復帰、既存診断。app と設定シェルの共通接続、追加の配信登録を一元所有する。
- 各担当は個別スタイル・テストを所有し、共通部の変更は 2F と調整。各タブで実ブラウザの通常・長文・失敗の証跡と保存・入力保持・制限の試験を残す。

## Wave 3　横断検証

- **3G** 表示と操作。合意見本と比較し、全タブで枠とタブの座標を比較。長い日本語・空白なしの URL・同じ接頭辞の候補、状態変化、接続失敗、狭幅、キー操作を確認。画面外への逸脱と意図しないスクロール・位置変動を検知する回帰テストを残す。
- **3H** 通知と機能。模擬失敗→通知→詳細→行の強調→安全なコピー→戻る→入力を保ち再試行。消えた通知も「エラーのみ」で探せること。配信と Discord、ロール、窓、運転、記憶、既存診断と最新追従を通し、関連する Soul 回帰試験を実行。
- 横断試験のファイルは分離。修正担当の重複を避け、必要に応じ先行担当に戻す。最終差分で再検証し、手元での操作手順・既知の制約を残す。

## 進行

- Wave 1 合格。[1A 共通 UI と分割](../waves/cockpit-settings-redesign/wave-1a-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-1a-review.md)、[1B 通知基盤](../waves/cockpit-settings-redesign/wave-1b-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-1b-review.md)。以後 Chromium の作業場所・ログは tmp へ隔離する。
- Wave 2 合格。遅い応答でのフォーカス喪失や二重送信、狭い画面でのボタン移動などを修正して再確認した。
  - [2C 配信・Discord](../waves/cockpit-settings-redesign/wave-2c-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-2c-review.md)
  - [2D ロール](../waves/cockpit-settings-redesign/wave-2d-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-2d-review.md)
  - [2E 運転・記憶](../waves/cockpit-settings-redesign/wave-2e-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-2e-review.md)
  - [2F ログと通知](../waves/cockpit-settings-redesign/wave-2f-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-2f-review.md)
- Wave 3 合格。2026-12-13 全8担当の実装と独立レビューを完了。
  - [3G 表示と操作](../waves/cockpit-settings-redesign/wave-3g-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-3g-review.md)。Chromium の3寸法でタブと外枠の位置が一定。1280×800 の通常表示では全6タブで本文スクロール不要。狭幅では本文で縦にスクロールする。
  - [3H 通知と機能](../waves/cockpit-settings-redesign/wave-3h-completion.md)・[レビュー](../reviews/cockpit-settings-redesign/wave-3h-review.md)。模擬接続失敗からログ確認、復帰、再試行まで成功。Soul の一括試験は2,783件中2,777件成功。環境の影響で失敗・省略された6件は個別に再実行し成功した。

## 本人確認

2026-12-13 本人が全6タブを確認し、画面のリファクタリングとして受け入れた。コミット・master へのマージ・push を承認。

[操作手順](../../../../apps/soul/README.md) を参照。普段の Cockpit を再読み込みして配信・Discord の準備を開く。長い窓名の選択、タブ移動、状態変更時に押したい場所が動かないかを確認する。失敗時は「詳細を見る」からログを読んで、戻ったときに入力が残っているかを見る。通知が消えた後はログの「エラーのみ」で探せる。ページの再読み込みでエラー履歴は消える。検証では模擬データを使い、実際の配信や VC への参加は行っていない。
