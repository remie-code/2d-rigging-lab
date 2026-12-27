# Wave 3 B　選んだ写真と本人の言葉を日記へ残す

[計画](../../orchestration/reflection-photo-diary-wave-plan.md) ／ [二人の合意](../../../memory/reflection-and-photo-diary.md) ／ [一時保管](wave-1-a.md) ／ [本人の振り返り](wave-2-a.md)

## 閉場から書き手へ

C の `role-hooks.mjs` が、振り返りに成功したときだけ、作業部屋と保存先ロールを `readDiaryReflection` に渡す。本人が任意で書いた UTF-8 の `reflection.json` から、伝言と選択順の写真を取り出す。ファイルを作らなかった場合や空の選択では、従来の保存条件を使う。伝言だけ、写真だけでも、転写に追加がない定期記録の直後に最後の書き手が動ける。

部屋で編集可能な一覧を信用せず、場が保持する台帳の ID で `readPhoto` を呼ぶ。同じ ID は先着。未知の ID、外部参照やパスを含む写真指定、画像の差し替えを除き、有効な項目は使う。ロール違い、出力自体が不正な場合は振り返りを渡さない。異常時は内容を含めずに知らせる。選んだ画像を一枚ずつ検査し、保存時にも一枚ずつ読み直す。C は最終保存の完了まで部屋を保持する。

書き手への追加の材料は本人の伝言、写真の受理時刻、添え書き。本文にどう記録するかは書き手が決める。作業部屋のパス、候補一覧、画像バイト列は材料に含めない。書き手の終了を確認してから、Git の変更一覧で最初に見つかる新規・変更済みの本文に写真の行を追記し、写真と本文を一緒にコミットする。本文を変更しなかったときは、この場で既に記録済みの本文を使う。どちらの本文もない書き損じや、文字化けを取り消したときは、同じ選択を使って既存の一回の再試行を行う。

## 整理と後日の参照

本文の行の例を示す。実際の識別子には小文字の16進数字が64桁入る。

```text
- 写真 [photo:<64桁>] 2026-12-26T21:00:00.000Z "最後の一枚"
```

識別子は `photo:` と、ロール ID（UTF-8）、NUL 1 バイト、元の JPEG の順に計算した SHA-256 をつなぐ。ロールの記憶フォルダ直下の `_photos/<64桁>.jpg` に置く。同一ロールで同じ画像を選び直したときはバイト列の重複保管を避ける。同じ本文を書き直して既存の写真の行が落ちた場合、前のコミットから行を補う。整理では本文の移動を許し、写真はパス・モード・中身が一致しないと処理を取り消す。

Wave 4 では `src/mind/diary-reflection.mjs` の `readDiaryPhoto(dir, roleId, id)` で保存済みの画像を読める。引数の `dir` と `roleId` は記憶の置き場から取る。ID の形式、リンク、ロールと内容の対応に加え、Git の HEAD にある通常ファイルと同じバイト列であることを確認し、失敗時には拒否する。

## 独立レビューを受けた修正

初回の合成試験では再現できていなかった次の3点を修正し、各条件を試験に追加した。

1. 定期記録直後に本人が写真だけを選び、書き手が本文を変えない場合も、同じ場の `record.files()` にある本文で、HEAD と現在の両方に存在する通常ファイルに追記する。
2. 書き手が写真付き本文を削除・改名した場合、変更対象の本文に既存の写真の行がすべて同じ数以上残ることを調べる。添え書きが欠けた場合も変更を取り消す。写真の行を維持した改名と本文の追記は許可する。
3. 伝言だけの日に書き手自身が最初の写真を作ることを防ぐため、書き手の開始前と終了後の両方で `_photos` の有無を確認する。書き手による画像の追加や変更は、アプリが選択分を保存する前に検出して取り消す。

2巡目では、Git の除外設定に `*.jpg` があるときにも模擬書き手が無断で画像を追加できることが分かった。書き手の前後で `_photos` 直下のファイル一覧も比較するようにした。開始時にあった名前がすべて残っているときだけ、新たに増えた予約形式の通常ファイルを取り除く。事前に存在した除外ファイルには触れず、未コミットの写真の読み出しも拒否する。既存の除外ファイルの保全を含めて回帰試験に追加した。

## 合成試験

Gnome B が `apps/soul/agent` で実行した。専用の一時フォルダ、合成の候補と転写、ファイルを書く模擬セッション、実際の Git を使用した。実日記・運用中の場には触れていない。実画像を会話中の本人に取り次ぐ試験は後続の波で行う。

```powershell
node --test src/mind/diary-reflection.test.mjs
node --test src/mind/memory.test.mjs src/mind/memory-garble.test.mjs src/mind/memory-organizer.test.mjs src/mind/memory-organizer-wording-pin.test.mjs src/mind/stream-wording-pin.test.mjs scripts/cockpit-venue-memory.test.mjs src/memory/memory-store.test.mjs src/memory/memory-store-organizer.test.mjs
node --test src/mind/memory.test.mjs src/mind/memory-garble.test.mjs src/mind/stream-wording-pin.test.mjs scripts/cockpit-venue-memory.test.mjs
node --check src/mind/diary-reflection.mjs
node --check src/mind/diary-reflection.test.mjs
```

新規試験は17件合格。隔離環境でリンクを作成できないため、最終確認は同じ一時フォルダ方式で通常権限で行った。無選択、伝言のみ、写真のみ、順序・重複・部分不良、別ロール、リンク、待機中の保存、定期記録直後、書き損じ・文字化けの再試行、保存障害、後日の書き直し、Git の除外設定、整理後の参照と写真の変更拒否を含む。

既存8ファイルの199件も全件合格。レビュー修正後に書き手関連の4ファイル94件を再実行し、全件合格した。`node --check` と対象差分の `git diff --check` は成功した。参考に次のコマンドで型を確認したところ、変更ファイルへの指摘はなく、依存先の `codex-session-memory.mjs`、`codex-session.mjs`、`llm-session.mjs` に計15件のエラーが出た。これらのファイルはBの対象外で、型検査全体は未合格。

```powershell
../../../node_modules/.bin/tsc.cmd --noEmit --allowJs --checkJs --skipLibCheck --target esnext --module nodenext --strictNullChecks src/mind/diary-reflection.mjs src/mind/memory.mjs src/mind/memory-organizer.mjs src/mind/venue-memory-recorder.mjs
```
