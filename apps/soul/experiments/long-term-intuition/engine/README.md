# 長期的直観の発生と見送りを比較する

[照合結果の用意](../matching/README.md) ／ [日記の出典](../memory/README.md) ／ [3本での比較](../../../../../discussion/ai-cohost/implementation/waves/long-term-intuition/wave-3-c.md)

試作直下で Node.js 24 を使う。合成試験は資料不要。実資料の検査には Wave 2 の照合結果、記憶、録画の manifest、画像の特徴量が必要。原文を含む資料や画面は端末内に留める。

```powershell
node --test engine/replay.test.mjs
node engine/verify.mjs
```

## 調整する

```js
import { loadPair } from './matching/load.mjs'
import { comparePair } from './engine/replay.mjs'

const pair = await loadPair('arknights', 'semantic', 'moment', 'month-earlier')
const run = comparePair(pair)
const single = comparePair(pair, { mode: 'strongest' })
const closer = comparePair(pair, { sensitivity: 0.5, minIntervalMs: 5000 })
const i = run.comparison.findIndex(c => c.outcome === 'recentOnly')
if (i >= 0) console.log(run.earlier.events[i].reason, run.recent.events[i].contributors[0].id)
```

Node 側で方式・粒度・基準ごとに読み込む。発言の意味を主に、語・画面・複合も比較できる。両版に一か月前の分布を使う `month-earlier`、各時点で標準化する `snapshot` を切り替える。後者が読込関数の既定なので、共通基準で見る場合は明示する。調整時は同じ pair を再利用し、重い解析を繰り返さない。`replay.mjs` と依存する `memory/contributions.mjs` はブラウザでも利用できる。試作の tmp 全体を配信しない。

## 1回の判定

1. 各版でその時点までの情報だけを使う。発言は利用できた時刻、画像は採取時刻。発言の未採用区間を補間しない。
2. 候補の標準得点 `standardScore` を z とし、z が正なら `normalized = 1 / (1 + (scale / z)^4)`、それ以外は0。尺度は意味4、語12、画面4、複合2.5。語では疎な一致が大きな値になり、複合では2方式を平均するため仮に尺度を分けた。確率や方式間で同じ意味を持つ値ではない。基準の分散が0のときは全件0。複合の片方だけが分散0なら、その成分を0とした照合結果を使う。
3. 同じ刺激と同じ experienceId の組で、直近の採用に寄与した時刻 `lastExposureMs` を引く。録画・版・方式・粒度・設定ごとに履歴を初期化する。発言は NFKC で同一の全文、画面は連続する類似区間、複合は両方の一致を使う。画面は各秒の画像と直近区間先頭の内積が0.95を下回ると新しい区間になる。言い換えや場面が変わった後の再登場は別の刺激になる。
4. 既出なら `penalty = habituation × 2^(-経過ms / halfLifeMs)`、初回は0。`score = normalized × (1 - penalty)` の順に候補を並べ、[寄与の計算](../memory/contributions.mjs)で同じ経験の代表だけを数える。最強一件か、複数の経験を重ねるかを選べる。対象は保存済みの上位30経験・各最大3候補。慣れで順位が変わっても保存範囲外は補わない。
5. 合計が正かつ `1 - sensitivity` 以上、直近の採用から `minIntervalMs` 以上なら採用。見送りや合計に入らなかった候補は履歴を更新しない。試作値は感度0.4、最小間隔10秒、慣れ0.75、半減期30秒、最大3経験の `overlap`。感度と慣れは0〜1。最小間隔は0以上、半減期は正の整数ms。慣れ0や間隔0でも比較できる。

## 辿れる情報

- `replay(rows, options)` は1版の `settings, events, summary` を返す。`rows` は loadPair の各版の時系列。各 event に刺激のキーと時刻、分布、慣れを外した合計 `unadjustedScore`、調整後の合計 `score`、直近採用からの経過 `sinceAcceptedMs`、採否 `accepted` と理由 `reason` を残す。経過が null なら先行する採用なし。
- 理由は候補なし `no-candidates`、基準分散0 `zero-variance`、慣れがなくても閾値未満または0点 `below-threshold`、慣れで通らない `habituation`、間隔不足 `interval`、採用 `accepted` の順。複数条件が当たる場合は先の理由を返す。
- 見送りでも `contributors` に寄与した候補と加点、`skipped` に加点しなかった候補と理由を持つ。各候補の raw、複合の z、標準得点、慣れの前後を残す。一節や前後は **同じ clipId、snapshot、commit** の記憶で候補 id から引く。
- `summary` は観測数、採用数、理由の内訳、最小間隔、10秒未満の隣接間隔数、任意の30秒間（両端の差が30秒未満）での最多採用数を返す。これらは判定後の表示用。
- `comparePair(pair, options)` は条件と各版の出典を保持し、両版の `events[i]` と `comparison[i]` が対応する。両方で採用 `both`、一か月前のみ `earlierOnly`、前日のみ `recentOnly`、両方見送り `neither` を `outcome` と `totals` で確認する。`sameExperience` は両採用時の首位の経験IDの一致。他は null。未観測の時間はどの区分にも数えない。
