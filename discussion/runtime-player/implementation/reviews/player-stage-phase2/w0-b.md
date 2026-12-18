# Wave 0 B　登録・選択・構図の保存と移行

[計画](../../orchestration/player-stage-phase2-plan.md)・[合意](../../../architecture/stage-phase2-decisions.md)・[現行の棚卸し](../../../research/runtime-player-responsibilities.md)。対象は既存の2D Player。検証に使うのは一時ディレクトリと合成データに限る。

## 現行で復元できるもの

[起動処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)は役割を解決し、同名スロットを排他してから実効 userData を `<defaultUserDataPath>/slots/<slotName>` に変更する。役割を選ぶだけの起動では保存しない。以下はすべてこのスロット内にある。

| 対象 | 保存・読込の基準 |
|---|---|
| [最後のExport](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-bridge-handlers.ts) | `startup-state/runtime-player-startup.json` の `lastRuntimeExportDirectory` 一件。手動で開けたときに更新。保存失敗でも読込自体は成功。起動時に見つからなければ同じ場所を再試行できる |
| [構図](../../../../../apps/runtime-player/src/main/window-state/window-state-document.ts) | `window-state/runtime-player.json` の `stageView.transform` 一件。倍率・移動量・座標系を含む。窓位置、最前面、Stage Motion は同じ文書の別項目。前回のフォルダと同時に保存された保証はない |
| [校正](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-store.ts) | 入力プロファイルと選択中の `activeProfileId`。人物の登録を共有しても別スロットに持ち出さない |
| [割当](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-export-identity.ts)・[揺れ](../../../../../apps/runtime-player/src/main/dynamics-tuning-profiles/dynamics-tuning-export-identity.ts) | 各格納先の `safePackageId/fingerprint.json`。packageHash があればそのハッシュを、なければ packageId・revision・パラメータ署名を使う。揺れは[定義の署名が違うと復元しない](../../../../../apps/runtime-player/src/main/dynamics-tuning-profiles/dynamics-tuning-state.ts) |
| [生理動作](../../../../../apps/runtime-player/src/main/physiology-profiles/physiology-export-identity.ts) | 専用の格納先と指紋。packageHash がない場合は packageId・revision を使い、パラメータ署名を含めない |

[旧形式から tracking-default へのコピー](../../../../../apps/runtime-player/src/main/profile-slots/legacy-adoption.ts)は独立した先行処理。対象は window-state、browser-source、model-mapping-profiles、dynamics-tuning-profiles、input-profiles、startup-state の6ディレクトリ。既存ディレクトリは丸ごとスキップするため、途中で壊れたコピーの完全性まで保証しない。起動側は例外を握り潰す。`.legacy-adopted.json` を今回の移行完了印に流用しない。

## Wave 2・3 への提案と試験例

以下は次段階の受け入れ条件。ここでの合格は現行の比較基準についてのもの。登録簿と新しい移行処理の動作は実装後に確認する。

共有登録簿は既定の userData 直下に置く。人物と姿に永続 ID を発行し、姿の ID を構図のキーにする。A から両方の userData パスとスロット名を受け取る。B は `main/characters/`、`main/stage/selection/`、`main/stage/framing/`、`control/selection/` を担当し、A が起動・交換・終了と既存の画面に接続する。

| 例 | 期待する結果 |
|---|---|
| 同じ2D Export を二つの Stage から登録。片方はフォルダの別表記を使用 | 検証済みの実フォルダと packageId が同じなら一件を再利用する。既存の人物への紐付けを暗黙に変更しない。もう一方で一覧を再取得すれば選べる |
| 同じ場所、同じ packageId で再書き出し。revision や packageHash が変化 | modelId と構図を維持する。割当・揺れ・生理動作は既存の各照合を通す。異なる指紋へ設定を複製しない |
| 別フォルダに同じパッケージの別姿、または同じ場所に別 packageId | 自動統合しない。後者は旧登録の自動復元時に不一致を示し、手動で新たに登録した場合は別 ID。フォルダ移動と複製は証拠だけでは判別できない。同じ場所・同じ packageId を別姿に使い回した場合は再書き出しと解釈する限界がある |
| A と B が同じ世代から別々の登録を追加、または同じ項目を別々に変更 | プロセス間で共有更新を直列化し、排他下で最新版を再読込して差分を適用する。別々の追加は両方残し、古い同一項目の変更は競合として再読込を促す。破損・未知版・ロック待ち失敗で空の登録簿を上書きしない |
| 旧スロット二つの最終 Export は X、構図は倍率 1.2 と 1.8。X→Y→X と交換し、片方だけ再起動 | 共有 X 一件に対し構図は二件。初見 Y は既定値、再選択時は各自の調整値。交換前の保存待ちは旧 modelId に対して完了させる。終了時も保存結果を確認。窓、校正、操作、出力 URL・認証は各スロットに残す |
| 共有 X の確定直後に A だけの保存に失敗。B は成功。A を再試行し、構図調整後さらに再起動 | 共有登録を再利用し、選択・モデル別構図・移行済み印をスロット内で一括確定する。A の旧データを残し、B は巻き戻さない。再起動で最新の構図を旧値に戻さない。各文書は同一ディレクトリの一時ファイルから置換し、失敗時は警告と再試行を提供する |
| 旧パスの欠損・破損、旧コピーの失敗、初回起動で履歴なし | 欠損時は元のパスと構図を再試行用に保持し、別モデルへ転用しない。読込失敗と新規を区別し、破損・未完を成功扱いしない。履歴なしならモデル登録を捏造せず開始する |

[スロットロック](../../../../../apps/runtime-player/src/main/profile-slots/slot-lock.ts)は別スロット間の共有更新を保護しない。現実装は所有者を書き込む途中の空ファイルも回収し得る。共有更新では排他の取得中、異常終了、他の所有者による再取得を別プロセスで試し、生存中の所有者を追い出さないことを確認する。

## 独立レビュー（第1回）

**判定は Wave 0 B 合格。** 計画と合意を起動・保存・旧コピー・各指紋の実装に照合した。担当差分は未追跡の本稿と以下のテスト3本。製品コードの変更、比較基準の不足、要修正の差分はない。

- [スロット別保存](../../../../../apps/runtime-player/src/main/profile-slots/slot-export-and-view.test.ts) 1件で、二つのロックを同時に保持し、片側だけ最終 Export を変更して両側の構図を再読込した。
- [コピー中断](../../../../../apps/runtime-player/src/main/profile-slots/legacy-adoption-retry.test.ts) 2件で、再試行時に保存先がなければ再コピーされ、空ディレクトリが残ると欠損のまま完了印が付くこと、原本とコピー済みの編集が保たれることを確認した。
- [指紋](../../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/export-profile-fingerprints.test.ts) 10件で、ハッシュ・版・操作パラメータへの依存と、ハッシュがないと画像だけの違いを識別できない点を確認した。登録の照合に実フォルダと packageId を使い、構図を永続 ID に結ぶ案はこの制約を踏まえた裁量判断として妥当。

リポジトリ直下で一時領域と合成データを使い、以下を再実行した。Vitest は新規13件を含む31ファイル167件すべて合格。型検査も終了コード0。共有登録簿の別プロセス間競合、片側失敗からの移行再試行、モデル交換後の構図復元は Wave 2・3 で実装後に検証する。

```powershell
node_modules/.bin/vitest.cmd run --root apps/runtime-player -c vitest.config.ts src/main/profile-slots src/main/startup-state src/main/window-state src/main/model-mapping-profiles src/main/dynamics-tuning-profiles src/main/physiology-profiles src/main/input-profiles
apps/runtime-player/node_modules/.bin/tsc.cmd --noEmit -p apps/runtime-player/tsconfig.json
```
