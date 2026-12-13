# Wave 2D 独立レビュー

2026-12-13 第2巡で合格。初回の保存、適用、作成のフォーカス消失は解消した。未解消の差し戻し事項はない。

## 第2巡の再検証

- ロール操作は送信中に aria-disabled で状態を示し、同期的に更新する pending.current で再送を防ぐ。性格の保存と初期化はコントローラーの最新状態で再送を防ぐ。場が開いている場合の編集禁止も維持している。
- 修正後の settings-role.browser.mjs は出力先のみ tmp/cockpit-settings-wave-2d-review2 に変更し、Chromium の作業場所とログを隔離して独立実行した。3 幅で全件成功。150 ms 遅延した 409 で保存・適用・作成・性格保存・初期化を検証。元のボタンで再試行でき、利用者が閉じるボタンへ移動した場合はそこに残る。同一タスクの連続クリックと待機中の Enter に対しても送信と通知は各 1 回だった。
- 関連 3 ファイルの Node 試験も 103 件成功。修正した 5 ファイルに末尾空白なし。型検査は実装担当の成功報告を参照した。全タブの座標比較と通知からログへの往復は Wave 3 の範囲。

## 初回の判断の根拠

[設計](../../../architecture/cockpit-settings-redesign.md) の「接続失敗で入力もフォーカスも奪わず再試行できる」に対し、`ui/settings/role.mjs` では処理中の `roleEditBusy`、`switching`、`newRoleBusy` を `roleLocked` にまとめ、押したボタン自体も disabled にする。処理後に有効になってもフォーカスは戻らない。

既存の `settings-role.browser.mjs` をメモリ上で変更し、模擬 409 を 150 ms 遅らせた。クリックから 230 ms 後（作成は通知確認の 80 ms 後）に document.activeElement を取得。1280×800、360×640、320×480 の全幅で、保存・適用・作成の失敗後は BODY、Fast と圧縮は操作した要素だった。重複送信を防いだまま再試行でき、待機中に別の場所へ移った場合はフォーカスを奪わないことを回帰試験で確認したい。

## 初回の検証と裁量

- [担当境界](../../orchestration/cockpit-settings-redesign-wave-plan.md) と 1A・1B 完了記録に沿って、RoleTab、専用スタイル、性格エディタ、関連するテスト差分を照合。シェルと性格保存の通知接続は 2F の担当。
- 見本の role、role-extra、personality、create と実装の 3 幅 21 枚を縮小一覧で比較。主画面、作成、性格の切替と Codex の折りたたみを確認。固定枠の余白、狭幅の縦積み、既存の診断・読み取り専用の教えを残す判断は許容する。
- cockpit-ui-settings、cockpit-ui、cockpit-ui-discord-g の Node 試験を独立実行し 103 件成功。遅延を入れた Chromium でも既存アサーションは全件成功。声の両方式の値保持、Discord 固定、場のロック、性格の未保存確認、失敗通知と再試行を含む。全 URL を模擬し、作業場所とログは tmp/cockpit-settings-wave-2d-review に隔離した。
- 再検証対象は上記 3 操作のフォーカス。全タブの座標比較と通知からログへの往復は Wave 3 で扱う。
