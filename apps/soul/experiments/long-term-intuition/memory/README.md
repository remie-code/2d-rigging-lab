# 録画より前の記憶を取り出す

試作ディレクトリ `apps/soul/experiments/long-term-intuition/` から実行する。Node.js と Git を使用し、試験は合成資料だけで動く。実資料の生成には、この端末の `apps/soul/agent/memories/chappy/` に独立した日記 Git が必要。

```powershell
node --test memory/prepare.test.mjs
node memory/prepare.mjs
```

[録画一覧](../stimuli/clips.json)の `broadcastDate` は日本時間の配信日。配信前日の末尾を `previous-day`、その日を暦でひと月戻した日の末尾を `month-earlier` とする。戻した月に同じ日がなければ月末に合わせる。例えば12月16日の配信なら12月15日末と11月15日末で比較する。

それぞれ翌日0時を `cutoffExclusive` として、その瞬間より前にコミットされた最後の版を使う。日記 Git の HEAD から第一親を辿り、コミット時刻が逆転した場合は生成を止める。作業中のファイルには触れない。選んだ版から全話題の日付付き本文を読み、ファイル名の日付も締切より前のものに限る。日記の目次、画像、後の書き直しは使わない。ここでの時点は Git に保存されていた時点であり、本人が実際に思い出せた時点は分からない。

## 一節から原文に戻る

出力先は Git から除外された `tmp/memory/<clipId>/<snapshot>.json`。日記全文を含むのでローカルでのみ扱う。CLI は識別子、締切、版、件数または欠損理由だけを表示する。

- `clipId`、`broadcastDate`、`snapshot`、`cutoffExclusive` が対象を表す。`commit` は日記 Git の版、`committedAt` はそのコミット時刻。
- `documents` の各項目に当時の相対パス `path`、ファイル名の日付 `date`、原本の Git オブジェクト ID `blob`、改行を LF に揃えた全文 `text` がある。空行と末尾改行は残す。同名でもパスが異なれば別の本文。
- 前後の表示は同じ版の同じパスにある `text` を使う。1行目を1、終端行を含め、`text.split('\n').slice(startLine - 1, endLine)` で該当行に戻れる。改行を含め元の状態を確認するには、日記 Git で `git show <commit>:<path>` を使う。
- `unavailable` は通常 `null`。締切前の版がなければ `no-prior-commit`、選んだ版に対象本文がなければ `no-dated-documents` で、いずれも `documents` は空配列。日記 Git 自体を読めない場合や破損時は処理を止める。

## 経験の幅と重複を調べる

上の資料を作った後、同じ試作ディレクトリで実行する。

```powershell
node --test memory/experiences.test.mjs
node memory/experiences.mjs
```

各版だけを入力として、`tmp/memory/<clipId>/<snapshot>-experiences.json` に `clipId`、`snapshot`、`commit`、`unavailable` と `experiences` を保存する。CLI の数値は下表の順の候補数と、最後に重複をまとめたグループ数。見出しは境界に使い、照合には本文を使う。

| grain | 照合する原文の幅 |
| --- | --- |
| moment | 一瞬の候補。行内で「」『』の外側の句点・感嘆符・疑問符で切った一文 |
| sequence | 一続きの候補。複数文を含む本文一行。この日記では主に段落や箇条書きの一項目 |
| episode | 一戦などの長い候補。人手で確認した範囲、または同じ見出しの下で本文を出現順に最大3行ずつまとめたうち2行以上の範囲。間の空行も残す |

`id` はパス・幅・位置・本文が同じなら版をまたいで共通。`text` が照合用の原文、`excerpt` は本人に届く想定の連続した一節。通常は先頭から、注釈で焦点の文を指定した場合はその文から、140字を目安に文末までを入れる。先頭の一文だけで超える場合は140コードポイントで切る。長い候補では照合に効いた箇所を一節に含まない場合もあり、画面で量と位置を確かめる必要がある。

同じ版の `path` と `blob` で本文を引く。本文の `text.slice(startOffset, endOffset)` が照合範囲、`text.slice(excerptStart, excerptEnd)` が一節。いずれも LF 化した全文上の UTF-16 コード単位、0始まりで終端を含まない。`startLine` と `endLine` は照合範囲の行番号で、1始まりで両端を含む。

### 一つの経験を何度も数えないために

- 同じ版の同じ刺激では、同じ `experienceId` の寄与を最大一つにする。一文・段落・一戦が入れ子でも、別の日記に同じ経験の再話があっても、この単位で扱う。出典はそれぞれ残す。同じ `path` と `blob` 上で `a.startOffset < b.endOffset && b.startOffset < a.endOffset` なら原文の重なりも直接確認できる。
- [人手による注釈](annotations.mjs)はパスと当時の blob が一致する箇所だけに適用する。該当行の一部だけが同じ話ならその文の前後で分ける。`groupBasis=annotated` の `kind` は記録された出来事が `event`、振り返りが `retelling`、想像や未実施の構想が `imagined`。原文を読んだ上での分類で、出来事の外部検証はしていない。
- ほかは `kind=unknown`、`groupBasis=proximity`。見出しと上記の範囲を手掛かりに、同じ範囲の候補を保守的に一つと数える。語の繰り返しは根拠に使わない。別の試行をまとめ過ぎることや、区切りを越えた一戦・別ファイルの再話を重ねて数えることがある。グループ数から本人の実際の経験数は推定できない。

確認例は `annotated-01` の一戦（`elden-ring/2026/10/2026-10-28.md` の31〜33行）、`annotated-02` の二つの話題に残った会話と後日の再話（11月11日と14日）。`annotated-04` と `05` は想像や構想を含む別の記録。`annotated-06` は12月12日の二つの話題にある同じ条件の確認で、今回のひと月前の版には出てこない。

## 同時に引っかかった経験の寄与

[contributions.mjs](contributions.mjs) の `contributions(candidates, { mode, limit })` に、一つの刺激に対する候補を渡す。各候補には `id`、`experienceId`、0〜1の `score` が必要。[発生制御側](../engine/replay.mjs)で照合の標準得点を変換し、慣れを反映した値を受け取る。入力を変更せず得点の高い順に並べ、同点では元の順を保つ。

同じ経験からは正の得点の先頭一件を代表にする。代表の得点を高い順に s1、s2、s3 とすると、`strongest` では s1 だけ、既定の `overlap` では s1 に `(1 - s1) × s2 / 2` と `(1 - s1) × s3 / 4` を加える。上限の `limit` は既定3。増やした場合も係数を順位ごとに半減する。この試算では二つ目以降の経験にも寄与を残しつつ、記憶が増えるだけで得点が上がり続けるのを抑える。

結果の `score` が合計、`contributors` の `contribution` が各加点。`skipped` の理由は得点ゼロの `zero`、同じ経験の `duplicate`、最強一件方式での次点以下の `strongest`、上限に達した `limit`、加算しても値が変わらない `saturated` の順に判定する。`duplicateOf` で同じ経験の代表の `id` を辿れる。上限などで代表自身が見送られた場合も同様。

```powershell
node --test memory/contributions.test.mjs
node memory/verify-contributions.mjs
```

後者は[照合済みの資料](../matching/README.md)と各版の経験一覧を読み取る。各版で標準化し、慣れと発生間隔を適用する前に全方式・全粒度の行を検査する。`withDuplicates` は重複を見送った行数、`overlapOnly` は重なりで初めて既定のしきい値に届いた行数。同一時刻に複数の行があり、実際の発生回数とは異なる。アークナイツの発言の意味・連続した文の例では、区間先頭から219,872ミリ秒と266,016ミリ秒の寄与と重複を出典付きで表示する。
