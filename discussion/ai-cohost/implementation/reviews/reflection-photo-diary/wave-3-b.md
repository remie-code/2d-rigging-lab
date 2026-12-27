# Wave 3 B　写真の保存と本人の言葉の独立レビュー

[計画と合格条件](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [実装と試験記録](../../waves/reflection-photo-diary/wave-3-b.md)

**3巡目で合格。** Review-Sylph B が専用の一時フォルダと合成資料だけで確認した。運用中の場、実日記には触れていない。

## 設計適合

固定の UTF-8 出力、ロールの照合、場のメモリ上の候補一覧による検証と保存直前の再読を確認した。書き手に渡す追加の材料は本人の伝言、写真ごとの受理時刻と添え書きで、部屋のパスや候補一覧を含まない。記録待ちの統合で選択を引き継ぎ、整理では写真のパス・モード・内容を維持する。写真の識別子をロールと画像内容から作り、同じ画像の重複保管を避ける方針は妥当。

## 初回の確認と差し戻し

`apps/soul/agent` で `node --test src/mind/diary-reflection.test.mjs` を実行し、11件合格。隔離環境で省略されたリンク2件は `node --test --test-name-pattern='hard-linked output|directory junction' src/mind/diary-reflection.test.mjs` を通常権限で実行し、どちらも合格した。無選択・伝言のみ・写真のみ、別ロール、無効な参照、同じパスでの書き直し、文字化けや書き損じの再試行、Git の除外設定と保存失敗、整理での本体移動と写真保護を確認した。既存8ファイル199件は実装担当の記録を参照した。

別途 `prepareMemoryFolder` で初期化した一時 Git、`createStreamRecordLog`、模擬書き手を使って `writeStreamRecord` に次の組み合わせを渡すと、既存試験で拾えていなかった問題が再現した。行番号は初回レビュー時のもの。

1. 定期記録で本文を作り、同じ転写のまま写真だけ選ぶ。書き手が本文を変えずに終了すると `diary-reflection.mjs:182` で追記を見送り、再試行後も `missing: true` で写真が残らない。この場の記録済み本文が使える場合の追記を検証する。
2. 写真付きの本文をその後の書き手が改名して書き直す。旧パスだけを照合する `diary-reflection.mjs:183–191` で保護されず、`written: true` でも写真の参照が消える。写真の行が落ちた改名や削除を検出し、対応が分からない変更は保存しない。
3. まだ写真がないロールで本人が伝言だけを残す。模擬書き手が本文と一緒に `_photos/<64桁>.jpg` を新設すると、`memory.mjs:258` の事前判定を通らずに未選択の画像がコミットされた。書き手の終了後に新しく作られた写真領域も検証する。

いずれも合成データでの再現。実際の閉場の進行は C、後日の会話への画像の取り次ぎは Wave 4 で扱う。

## 2巡目

初回3件の手順を再度実行した。写真だけの追記は同じ場で保存済みの本文に入り、改名時の写真行の消失は取り消され、元の本文と添え書きが残った。書き手が初めて作った未選択画像は通常の Git 設定で拒否され、読み取りにも失敗した。専用テストは16件中14件が隔離環境で合格し、リンク2件は同環境では省略された。

残る1件は、初回3件目と Git の除外設定を合わせた場合に再現した。テスト用日記の `.git/info/exclude` に `*.jpg` を指定し、伝言のみを渡された書き手が最初の `_photos/<64桁>.jpg` と対応する本文の参照を追加すると、`written: true` で `readDiaryPhoto` も画像を読み出した。`attachDiaryPhotos` が照合する Git の一覧から未追跡の除外画像が抜けるため、選択していない写真が作業ツリーに残る。この場合も保存と後日の読み出しから除外する必要がある。

## 3巡目

2巡目の合成試験と同じ除外設定で再確認した。書き手が足した画像は取り除かれ、本文の変更も取り消され、`written: false` と `needsReview: true` が返った。もとからあった除外対象のファイルは維持され、どちらも `readDiaryPhoto` からは読めなかった。別の一時日記で、正式な保存後は読めること、作業ツリーだけを差し替えた場合と HEAD 側だけが違う場合は両方とも読めないことを確認した。

変更の影響がある7件を以下で独立に実行し、全件合格した。既存差分の `git diff --check` も成功。各巡の試験には重複がある。今回の担当範囲に未解消の指摘はない。

```powershell
node --test --test-name-pattern='a writer cannot|ignored photos|only selected photos|a photo-only addition|a writer rename|organisation can move' src/mind/diary-reflection.test.mjs
```
