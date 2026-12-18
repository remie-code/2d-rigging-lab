# Wave 3 B　通常版の設定を独立照合

**Wave 3 B は合格。** [計画](../../orchestration/player-stage-phase4-plan.md)と[合意](../../../architecture/stage-phase4-decisions.md)に基づき、[通常版の照合処理](../../../../../experiments/player-stage-phase4/migration/normal.mjs)と依存先をレビューした。通常版の変更と起動は A が担当し、B は読み取りだけを行った。

| 照合時点 | 比較基準 | 独立実行の結果 |
|---|---|---|
| 適用前 | [W0 退避](w0-a.md) | 123 件すべてバイト一致 |
| 適用直後・起動前 | [W2 移行候補](w2-b.md) | 128 件すべてバイト一致 |
| 二人の同時起動中 | 同じ移行候補 | 128 件のうち 124 件がバイト一致。選択とウィンドウ各 2 件を再保存 |

二人の選択文書は構図を含め JSON が同値。ウィンドウは既存の各枠が残り、動作・環境設定が一致した。旧文書の構図は元の値または選択中の 2D と同値の場合に限り許容した。起動を維持して Wave 4 に引き継ぐ。終了・再起動後の復元はそこで確認する。

## 保護対象

- 退避の集計と変更台帳は SHA-256 を固定。両者の設定を別途集計すると、121 件は不変、登録簿と本人の選択文書を更新、5 件を追加、削除なし。追加は旧登録簿の控え、本人の配信枠、チャッピーの選択と両出力。接続設定は両 Stage の 3 件と旧ルートの Browser 設定 1 件が不変。
- 本人の人物 ID と既存 2D を維持し、同じ人物に正式 3D を追加。チャッピーの 2D は旧起動先と一致。二人とも自分の 2D を選択。本人は試用時の 2D・3D 構図と配信枠を引き継いで Spout2 のみ、チャッピーは旧構図を引き継いで Browser Source のみ。
- 保存入力 5 件と選択中の ID、校正 4 区分、本人のマッピング 13 文書を維持。[W2](w2-b.md)で確認済みの 16 枠の対応を退避側で再検査した。本人の選択入力に対応する 3D 正面合わせは未保存。初回は本人が行う。

## 再現

Windows、リポジトリ直下で構文 2 件と[試験](../../../../../experiments/player-stage-phase4/migration/normal.test.mjs)6 件が成功。各モードは該当する時点だけで実行する。対象は旧ルートと通常の 2 Stage の保存設定。配布物全体の照合は A、実際の受信は C が確認する。

~~~powershell
$m = 'experiments/player-stage-phase4/migration'
node --check "$m/normal.mjs"
node --check "$m/normal.test.mjs"
node --permission '--allow-fs-read=*' --test --test-isolation=none "$m/normal.test.mjs"
node --permission '--allow-fs-read=*' "$m/normal.mjs" --before
node --permission '--allow-fs-read=*' "$m/normal.mjs" --applied
node --permission '--allow-fs-read=*' "$m/normal.mjs" --restored
~~~
