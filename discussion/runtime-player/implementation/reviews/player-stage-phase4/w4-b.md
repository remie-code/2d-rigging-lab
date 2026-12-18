# Wave 4 B　切替と再起動後の保存設定

**再起動後までの設定復元は合格。** [計画](../../orchestration/player-stage-phase4-plan.md)と[合意事項](../../../architecture/stage-phase4-decisions.md)に沿い、通常版を読み取り専用で独立照合した。

| 通常版の確認時点 | 照合方法 | 結果 |
|---|---|---|
| 開始時の 2D | `switch.mjs --2d` | 合格 |
| 本人の 3D 表示中 | `switch.mjs --3d` | 合格 |
| 本人の 2D 復帰後 | `switch.mjs --2d` | 合格 |
| 二人の初回終了後 | `normal.mjs --restored` | 合格 |
| 二人の再起動後 | `normal.mjs --restored` | 合格 |

[W0 退避](w0-a.md)の対象 123 件と [W2 の固定した変更台帳](w2-b.md)から期待値を別途計算し、候補 128 件と照合した。相対パス順のファイル名・ハッシュ一覧の SHA-256 は `ed9aaf4fd3036b2d134cef2ebae71a54547e1f81e30ba0f057643c559e5e5b17` で、[切替の検査](../../../../../experiments/player-stage-phase4/migration/switch.mjs)の固定値と一致。

5 時点とも 128 件中 124 件が候補とバイト一致。入力、2D マッピング、出力、接続設定を維持した。二人の選択文書は 3D 時の本人の選択 ID だけを切り替えた期待値と、構図を含めて JSON が同値。ウィンドウ 2 件は既存の各枠が残り、動作・環境設定が一致した。[W3 の検査](w3-b.md)に加え、3D 時の本人の旧ウィンドウ文書には登録済みの 3D 構図の反映も許容した。

## 再現と範囲

Windows、Node 24.19.0、リポジトリ直下で構文 2 件と切替 5 件・復元 6 件のテストが全件成功。実機照合は表の各時点で `node --permission '--allow-fs-read=*'` に下記のディレクトリのスクリプトと表の引数を続けて実行した。

~~~powershell
$m = 'experiments/player-stage-phase4/migration'
node --permission '--allow-fs-read=*' --check "$m/switch.mjs"
node --permission '--allow-fs-read=*' --check "$m/switch.test.mjs"
node --permission '--allow-fs-read=*' --test --test-isolation=none "$m/normal.test.mjs" "$m/switch.test.mjs"
~~~

対象は旧ルートと通常の 2 Stage の保存設定。本人の初回 3D 正面合わせは未保存で、実入力での確認が残る。映像・接続の実測は C が担当。再起動後の最終終了は今回の判定に含めていない。
